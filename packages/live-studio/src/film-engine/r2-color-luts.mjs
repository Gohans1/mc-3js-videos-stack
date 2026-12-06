import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

import { colorGrade } from "film-stage/grade-color";
import { LOOK_IDS, LOOKS, resolveGrade } from "film-stage/looks";
import { readLUT } from "film-stage/lut";
import { Color } from "three";

import { DEFAULT_PRESETS_FILE, LutUpload, openGrades, PresetUpload } from "../grades.mjs";
import { atomicWriteJsonSync, atomicWriteSync } from "../safe-fs.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import {
  assertRangePair,
  assertSafeJsonValue,
  isPlainObject,
  OpError,
  stripBom,
  UsageError,
} from "./args.mjs";
import { sortShots } from "./cam-shots.mjs";
import { decodeFrameRgba } from "./scopes.mjs";

const LUT_URL_RE = /^\/studio-luts\/[a-f0-9]{64}\.(cube|3dl)$/;

const round3 = (n) => Math.round(n * 1000) / 1000;
const round4 = (n) => Math.round(n * 10_000) / 10_000;
const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const SPATIAL_BASIC_KEYS = [
  "sharpen",
  "clarity",
  "halation",
  "soften",
  "fringe",
  "fisheye",
  "vignette",
  "particles",
  "dither",
];

const ADJUST_RESET_FIELDS = ["look", "basic", "hsl", "curves", "wheels", "lut"];
const SHOT_RESET_FIELDS = [
  "adjust",
  "camera",
  "optics",
  "shutter",
  "anim",
  "transition",
  "hits",
  "continuityAxis",
];

const deepMerge = (base, patch) => {
  if (!isPlainObject(base) || !isPlainObject(patch)) return structuredClone(patch);
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : structuredClone(v);
  }
  return out;
};

const srgbToLinear = (s) => {
  const c = clamp(s, 0, 1);
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const linearRgbToOklab = (rIn, gIn, bIn) => {
  const r = Math.max(0, rIn);
  const g = Math.max(0, gIn);
  const b = Math.max(0, bIn);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

export const oklabTonalWeights = (L) => {
  const s = smoothstep(0.55, 0.15, L);
  const h = smoothstep(0.45, 0.85, L);
  return [s, Math.max(0, 1 - s - h), h];
};

export const oklabSkinWeight = (lab) => {
  const c = Math.hypot(lab[1], lab[2]);
  if (c < 0.02 || c > 0.2 || lab[0] < 0.25 || lab[0] > 0.92) return 0;
  const h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
  const d = h < 20 ? 20 - h : h > 75 ? h - 75 : 0;
  return clamp(1 - d / 10, 0, 1);
};

const downsample2 = (buf, w, h) => {
  const nw = Math.max(1, Math.floor(w / 2));
  const nh = Math.max(1, Math.floor(h / 2));
  const out = new Float32Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const y0 = y * 2;
    const y1 = Math.min(h - 1, y0 + 1);
    for (let x = 0; x < nw; x++) {
      const x0 = x * 2;
      const x1 = Math.min(w - 1, x0 + 1);
      const i00 = (y0 * w + x0) * 4;
      const i10 = (y0 * w + x1) * 4;
      const i01 = (y1 * w + x0) * 4;
      const i11 = (y1 * w + x1) * 4;
      const oi = (y * nw + x) * 4;
      for (let c = 0; c < 4; c++) {
        out[oi + c] = 0.25 * (buf[i00 + c] + buf[i10 + c] + buf[i01 + c] + buf[i11 + c]);
      }
    }
  }
  return { buf: out, w: nw, h: nh };
};

const shrinkRgbaToUnit = (rgba, width, height, maxDim = 96) => {
  const total = width * height;
  let cur = new Float32Array(total * 4);
  for (let i = 0; i < total * 4; i++) cur[i] = rgba[i] / 255;
  let w = width;
  let h = height;
  while (w > maxDim || h > maxDim) {
    const next = downsample2(cur, w, h);
    cur = next.buf;
    w = next.w;
    h = next.h;
  }
  return { buf: cur, w, h };
};

const statsFromUnitSrgb = (buf, skinProtect, gradeFn = null) => {
  const n = buf.length / 4;
  const acc = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  const cwsum = [0, 0, 0];
  let chromaNum = 0;
  let chromaDen = 0;
  let skinA = 0;
  let skinB = 0;
  let skinW = 0;
  let validCount = 0;
  const tmpColor = gradeFn ? new Color() : null;

  for (let i = 0; i < buf.length; i += 4) {
    const alpha = buf[i + 3];
    if (alpha <= 1e-3) continue;
    validCount++;
    let sr = buf[i];
    let sg = buf[i + 1];
    let sb = buf[i + 2];
    if (gradeFn && tmpColor) {
      tmpColor.setRGB(sr, sg, sb);
      gradeFn(tmpColor);
      sr = clamp(tmpColor.r, 0, 1);
      sg = clamp(tmpColor.g, 0, 1);
      sb = clamp(tmpColor.b, 0, 1);
    }
    const lab = linearRgbToOklab(srgbToLinear(sr), srgbToLinear(sg), srgbToLinear(sb));
    const sk = oklabSkinWeight(lab);
    const cw = skinProtect ? 1 - 0.8 * sk : 1;
    const w = oklabTonalWeights(lab[0]);
    for (let k = 0; k < 3; k++) {
      const wk = w[k];
      acc[k][0] += wk;
      acc[k][1] += wk * lab[0];
      acc[k][2] += wk * cw * lab[1];
      acc[k][3] += wk * cw * lab[2];
      cwsum[k] += wk * cw;
    }
    chromaNum += cw * Math.hypot(lab[1], lab[2]);
    chromaDen += cw;
    skinA += sk * lab[1];
    skinB += sk * lab[2];
    skinW += sk;
  }

  const denom = Math.max(1, validCount || n);
  const bands = [0, 1, 2].map((k) => {
    const w = Math.max(1e-9, acc[k][0]);
    const c = Math.max(1e-9, cwsum[k]);
    return [acc[k][0] / denom, acc[k][1] / w, acc[k][2] / c, acc[k][3] / c];
  });
  const sw = Math.max(1e-9, skinW);
  return {
    bands,
    chroma: chromaNum / Math.max(1e-9, chromaDen),
    skin: [skinA / sw, skinB / sw, skinW / denom],
  };
};

const computeResiduals = (cur, ref) => {
  const r = [];
  for (let k = 0; k < 3; k++) {
    const w = Math.sqrt(clamp(Math.min(cur.bands[k][0], ref.bands[k][0]) * 3, 0, 1));
    r.push((cur.bands[k][1] - ref.bands[k][1]) * w);
    r.push((cur.bands[k][2] - ref.bands[k][2]) * w * 2);
    r.push((cur.bands[k][3] - ref.bands[k][3]) * w * 2);
  }
  r.push((cur.chroma - ref.chroma) * 2);
  return r;
};

const computeOklabDeltaE = (cur, ref) => {
  let wSum = 0;
  let dSum = 0;
  for (let k = 0; k < 3; k++) {
    const w = Math.min(cur.bands[k][0], ref.bands[k][0]);
    if (w <= 1e-6) continue;
    const dl = cur.bands[k][1] - ref.bands[k][1];
    const da = cur.bands[k][2] - ref.bands[k][2];
    const db = cur.bands[k][3] - ref.bands[k][3];
    dSum += w * Math.hypot(dl, da, db);
    wSum += w;
  }
  if (wSum <= 1e-9) {
    let fallback = 0;
    for (let k = 0; k < 3; k++) {
      fallback += Math.hypot(
        cur.bands[k][1] - ref.bands[k][1],
        cur.bands[k][2] - ref.bands[k][2],
        cur.bands[k][3] - ref.bands[k][3],
      );
    }
    return fallback / 3;
  }
  return dSum / wSum;
};

const PARAM_COUNT = 14;

const vectorToGrade = (x) => {
  const basic = {
    exposure: round3(clamp(x[0] * 25, -100, 100)),
    contrast: round3(clamp(x[1] * 40, -100, 100)),
    saturation: round3(clamp(x[2] * 100, -100, 100)),
    temp: round3(clamp(x[3] * 80, -100, 100)),
    tint: round3(clamp(x[4] * 80, -100, 100)),
  };
  const wheels = {
    mode: "log",
    shadows: { rgb: [round4(clamp(x[5], -1, 1)), round4(clamp(x[6], -1, 1)), round4(clamp(x[7], -1, 1))] },
    midtones: { rgb: [round4(clamp(x[8], -1, 1)), round4(clamp(x[9], -1, 1)), round4(clamp(x[10], -1, 1))] },
    highlights: {
      rgb: [round4(clamp(x[11], -1, 1)), round4(clamp(x[12], -1, 1)), round4(clamp(x[13], -1, 1))],
    },
  };
  return { basic, wheels };
};

const solveLinearSystem = (matIn, rhsIn) => {
  const n = rhsIn.length;
  const a = matIn.map((row) => Float64Array.from(row));
  const b = Float64Array.from(rhsIn);
  for (let col = 0; col < n; col++) {
    let piv = col;
    let best = Math.abs(a[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(a[row][col]);
      if (v > best) {
        best = v;
        piv = row;
      }
    }
    if (best < 1e-14) return null;
    if (piv !== col) {
      [a[col], a[piv]] = [a[piv], a[col]];
      const tmp = b[col];
      b[col] = b[piv];
      b[piv] = tmp;
    }
    const diag = a[col][col];
    for (let row = col + 1; row < n; row++) {
      const f = a[row][col] / diag;
      if (f === 0) continue;
      for (let k = col; k < n; k++) a[row][k] -= f * a[col][k];
      b[row] -= f * b[col];
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = 0;
    for (let k = i + 1; k < n; k++) s += a[i][k] * x[k];
    x[i] = (b[i] - s) / a[i][i];
  }
  return x;
};

const skinHueDegOf = (st) => (Math.atan2(st.skin[1], st.skin[0]) * 180) / Math.PI;

const angularDistanceDeg = (a, b) => {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
};

const scaleChromaParams = (x, k) => {
  const out = Float64Array.from(x);
  out[3] *= k;
  out[4] *= k;
  for (const base of [5, 8, 11]) {
    const mean = (out[base] + out[base + 1] + out[base + 2]) / 3;
    out[base] = mean + (out[base] - mean) * k;
    out[base + 1] = mean + (out[base + 1] - mean) * k;
    out[base + 2] = mean + (out[base + 2] - mean) * k;
  }
  return out;
};

export const solveColorMatchFromRgba = (
  srcRgba,
  srcW,
  srcH,
  refRgba,
  refW,
  refH,
  { skinProtect = true, maxIter = 16, maxDim = 96 } = {},
) => {
  const cur = shrinkRgbaToUnit(srcRgba, srcW, srcH, maxDim);
  const ref = shrinkRgbaToUnit(refRgba, refW, refH, maxDim);
  const refStats = statsFromUnitSrgb(ref.buf, skinProtect);
  const srcStats = statsFromUnitSrgb(cur.buf, skinProtect);
  const srcSkinStats = statsFromUnitSrgb(cur.buf, true);

  let x = new Float64Array(PARAM_COUNT);
  const lambdaReg = 0.025;
  const evalVec = (vec) => {
    const g = vectorToGrade(vec);
    const fn = colorGrade(g.basic, { wheels: g.wheels });
    const st = statsFromUnitSrgb(cur.buf, skinProtect, fn);
    const res = computeResiduals(st, refStats);
    let cost = 0;
    for (let i = 0; i < res.length; i++) cost += res[i] * res[i];
    let reg = 0;
    for (let i = 0; i < PARAM_COUNT; i++) reg += vec[i] * vec[i];
    return { st, res, cost: cost + lambdaReg * lambdaReg * reg };
  };

  let state = evalVec(x);
  const beforeResidual = Math.sqrt(state.cost);
  const beforeDeltaE = computeOklabDeltaE(srcStats, refStats);

  let mu = 1e-3;
  let iterations = 0;
  const maxSteps = clamp(Math.trunc(maxIter || 16), 1, 64);

  if (beforeResidual >= 1e-5) {
    for (let iter = 0; iter < maxSteps; iter++) {
      iterations = iter + 1;
      const h = 1e-2;
      const rLen = state.res.length;
      const jac = Array.from({ length: rLen }, () => new Float64Array(PARAM_COUNT));
      for (let j = 0; j < PARAM_COUNT; j++) {
        const xp = Float64Array.from(x);
        xp[j] = clamp(xp[j] + h, -1, 1);
        const step = xp[j] - x[j];
        if (Math.abs(step) < 1e-9) continue;
        const rp = evalVec(xp).res;
        for (let i = 0; i < rLen; i++) jac[i][j] = (rp[i] - state.res[i]) / step;
      }

      const a = Array.from({ length: PARAM_COUNT }, () => new Float64Array(PARAM_COUNT));
      const grad = new Float64Array(PARAM_COUNT);
      for (let i = 0; i < rLen; i++) {
        const row = jac[i];
        const ri = state.res[i];
        for (let p = 0; p < PARAM_COUNT; p++) {
          grad[p] += row[p] * ri;
          for (let q = 0; q < PARAM_COUNT; q++) {
            a[p][q] += row[p] * row[q];
          }
        }
      }
      for (let p = 0; p < PARAM_COUNT; p++) {
        grad[p] += lambdaReg * lambdaReg * x[p];
        a[p][p] += lambdaReg * lambdaReg + mu * (1 + a[p][p]);
      }

      const negGrad = new Float64Array(PARAM_COUNT);
      for (let p = 0; p < PARAM_COUNT; p++) negGrad[p] = -grad[p];
      const dx = solveLinearSystem(a, negGrad);
      if (!dx) break;

      const xn = new Float64Array(PARAM_COUNT);
      for (let p = 0; p < PARAM_COUNT; p++) xn[p] = clamp(x[p] + dx[p], -1, 1);
      const next = evalVec(xn);
      if (next.cost < state.cost) {
        const improved = state.cost - next.cost;
        x = xn;
        state = next;
        mu = Math.max(1e-6, mu * 0.3);
        if (improved < 1e-7) break;
      } else {
        mu *= 10;
        if (mu > 1e4) break;
      }
    }
  }

  let skinHueShiftDeg = 0;
  let skinClamped = false;
  if (srcSkinStats.skin[2] > 0.002) {
    const h0 = skinHueDegOf(srcSkinStats);
    const measureSkinShift = (vec) => {
      const g = vectorToGrade(vec);
      const fn = colorGrade(g.basic, { wheels: g.wheels });
      const st = statsFromUnitSrgb(cur.buf, true, fn);
      return angularDistanceDeg(skinHueDegOf(st), h0);
    };
    skinHueShiftDeg = measureSkinShift(x);
    if (skinProtect && skinHueShiftDeg > 8) {
      skinClamped = true;
      let k = 1;
      let candidate = x;
      for (let s = 0; s < 16; s++) {
        k *= 0.7;
        candidate = scaleChromaParams(x, k);
        skinHueShiftDeg = measureSkinShift(candidate);
        if (skinHueShiftDeg <= 8) break;
      }
      if (skinHueShiftDeg > 8) {
        candidate = scaleChromaParams(x, 0);
        skinHueShiftDeg = measureSkinShift(candidate);
      }
      x = candidate;
      state = evalVec(x);
    }
  }

  const grade = vectorToGrade(x);
  const afterDeltaE = computeOklabDeltaE(state.st, refStats);
  return {
    grade,
    beforeDeltaE: round4(beforeDeltaE),
    afterDeltaE: round4(afterDeltaE),
    beforeResidual: round4(beforeResidual),
    afterResidual: round4(Math.sqrt(state.cost)),
    skinProtect,
    skinSharePct: round3(srcSkinStats.skin[2] * 100),
    skinHueShiftDeg: round3(skinHueShiftDeg),
    skinClamped,
    iterations,
    sampledSize: { src: [cur.w, cur.h], ref: [ref.w, ref.h] },
  };
};

const sampleLutTextureTrilinear = (texture, r, g, b) => {
  const size = texture.image.width;
  const data = texture.image.data;
  const dMin = texture.domainMin;
  const dMax = texture.domainMax;
  const nr = clamp((r - dMin.x) / Math.max(1e-9, dMax.x - dMin.x), 0, 1) * (size - 1);
  const ng = clamp((g - dMin.y) / Math.max(1e-9, dMax.y - dMin.y), 0, 1) * (size - 1);
  const nb = clamp((b - dMin.z) / Math.max(1e-9, dMax.z - dMin.z), 0, 1) * (size - 1);

  const r0 = Math.floor(nr);
  const g0 = Math.floor(ng);
  const b0 = Math.floor(nb);
  const r1 = Math.min(size - 1, r0 + 1);
  const g1 = Math.min(size - 1, g0 + 1);
  const b1 = Math.min(size - 1, b0 + 1);
  const fr = nr - r0;
  const fg = ng - g0;
  const fb = nb - b0;

  const at = (ri, gi, bi, c) => data[(bi * size * size + gi * size + ri) * 4 + c];
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c000 = at(r0, g0, b0, c);
    const c100 = at(r1, g0, b0, c);
    const c010 = at(r0, g1, b0, c);
    const c110 = at(r1, g1, b0, c);
    const c001 = at(r0, g0, b1, c);
    const c101 = at(r1, g0, b1, c);
    const c011 = at(r0, g1, b1, c);
    const c111 = at(r1, g1, b1, c);

    const c00 = c000 + (c100 - c000) * fr;
    const c10 = c010 + (c110 - c010) * fr;
    const c01 = c001 + (c101 - c001) * fr;
    const c11 = c011 + (c111 - c011) * fr;
    const c0 = c00 + (c10 - c00) * fg;
    const c1 = c01 + (c11 - c01) * fg;
    out[c] = c0 + (c1 - c0) * fb;
  }
  return out;
};

export const exportGradeToCube = (
  rawGrade,
  { size = 33, title = "Exported Grade", publicDir = null } = {},
) => {
  if (!Number.isInteger(size) || size < 2 || size > 65) {
    throw new UsageError(`Invalid LUT size ${size}: expected integer between 2 and 65 (e.g. 17, 33, 65)`);
  }
  const resolved = resolveGrade(rawGrade ?? {});
  const disabled = resolved.enabled === false;
  const basic = resolved.basic ?? {};
  const leftOut = [];
  if (!disabled) {
    for (const k of SPATIAL_BASIC_KEYS) {
      if (Math.abs(basic[k] ?? 0) > 1e-6) leftOut.push(k);
    }
  }

  let stackedLut = null;
  let lutAmount = 0;
  if (!disabled && resolved.lut && resolved.lut.enabled !== false && (resolved.lut.amount ?? 100) > 0) {
    if (typeof resolved.lut.url !== "string" || !LUT_URL_RE.test(resolved.lut.url)) {
      throw new UsageError(`Invalid LUT url "${String(resolved.lut.url)}"`);
    }
    if (!publicDir) {
      leftOut.push("lut");
    } else {
      const lutPath = assertInsideDir(publicDir, resolved.lut.url.replace(/^\/+/, ""), "LUT");
      if (!existsSync(lutPath)) {
        throw new OpError(`Referenced LUT file not found: "${lutPath}"`, "NOT_FOUND");
      }
      const source = readFileSync(lutPath, "utf8");
      const fmt = resolved.lut.url.endsWith(".3dl") ? "3dl" : "cube";
      stackedLut = readLUT(source, fmt);
      lutAmount = clamp((resolved.lut.amount ?? 100) / 100, 0, 1);
    }
  }

  const safeTitle = String(title || "Exported Grade")
    .replace(/[\r\n"]/g, " ")
    .trim();
  const lines = [
    `TITLE "${safeTitle}"`,
    "DOMAIN_MIN 0.0 0.0 0.0",
    "DOMAIN_MAX 1.0 1.0 1.0",
    `LUT_3D_SIZE ${size}`,
  ];

  const gradeFn = disabled ? (c) => c : colorGrade(basic, resolved);
  const c = new Color();
  const denom = size - 1;
  try {
    for (let bi = 0; bi < size; bi++) {
      const b = bi / denom;
      for (let gi = 0; gi < size; gi++) {
        const g = gi / denom;
        for (let ri = 0; ri < size; ri++) {
          const r = ri / denom;
          c.setRGB(r, g, b);
          gradeFn(c);
          let outR = clamp(c.r, 0, 1);
          let outG = clamp(c.g, 0, 1);
          let outB = clamp(c.b, 0, 1);
          if (stackedLut && lutAmount > 0) {
            const [lr, lg, lb] = sampleLutTextureTrilinear(stackedLut, outR, outG, outB);
            outR = clamp(outR + (lr - outR) * lutAmount, 0, 1);
            outG = clamp(outG + (lg - outG) * lutAmount, 0, 1);
            outB = clamp(outB + (lb - outB) * lutAmount, 0, 1);
          }
          if (!Number.isFinite(outR) || !Number.isFinite(outG) || !Number.isFinite(outB)) {
            throw new OpError("Grade evaluation produced non-finite RGB value", "INVALID_GRADE");
          }
          lines.push(`${outR.toFixed(6)} ${outG.toFixed(6)} ${outB.toFixed(6)}`);
        }
      }
    }
  } finally {
    stackedLut?.dispose();
  }

  return {
    title: safeTitle,
    size,
    entryCount: size ** 3,
    leftOut,
    cube: lines.join("\n") + "\n",
  };
};

const publicDirFor = (ctx, override) => {
  if (override === undefined) return join(ctx.projectDir, "public");
  try {
    return assertInsideDir(ctx.projectDir, override, "publicDir");
  } catch (err) {
    throw new UsageError(err.message);
  }
};

const presetsFileFor = (ctx, override) => {
  if (override === undefined) return DEFAULT_PRESETS_FILE;
  try {
    return assertInsideDir(ctx.projectDir, override, "presetsFile");
  } catch (err) {
    throw new UsageError(err.message);
  }
};

const resolveAdjustItemIdx = (items, { id, index }) => {
  if (id !== undefined) {
    const idx = items.findIndex((it) => it.id === id);
    if (idx < 0) throw new OpError(`Adjustment clip "${id}" not found`, "NOT_FOUND");
    return idx;
  }
  if (index !== undefined) {
    if (!Number.isInteger(index) || index < 0 || index >= items.length) {
      throw new OpError(`Adjustment index ${index} out of bounds`, "NOT_FOUND");
    }
    return index;
  }
  if (items.length === 1) return 0;
  throw new UsageError("Specify id or index to target an adjustment clip");
};

const resolveShotIdx = async (shots, { id, index, at, clock }, ctx) => {
  if (id !== undefined) {
    const idx = shots.findIndex((s) => s.id === id);
    if (idx < 0) throw new OpError(`Shot "${id}" not found`, "NOT_FOUND");
    return idx;
  }
  if (index !== undefined) {
    if (!Number.isInteger(index) || index < 0 || index >= shots.length) {
      throw new OpError(`Shot index ${index} out of bounds`, "NOT_FOUND");
    }
    return index;
  }
  if (at !== undefined) {
    const t = await ctx.resolveTime(at, clock ?? "scene");
    const idx = shots.findLastIndex((s) => s.t <= t + 1e-6);
    if (idx >= 0) return idx;
    throw new OpError(`No shot found at t=${t}`, "NOT_FOUND");
  }
  if (shots.length === 1) return 0;
  throw new UsageError("Specify id, index, or at to target a shot");
};

const resolveGradeTarget = async (params, ctx) => {
  if (isPlainObject(params.grade)) {
    return { grade: params.grade, source: "inline", title: params.title ?? "Grade" };
  }
  if (params.shot !== undefined) {
    const got = await ctx.readOrDefault("shots");
    const shots = sortShots(Array.isArray(got.data) ? got.data : []);
    const idx =
      typeof params.shot === "number"
        ? await resolveShotIdx(shots, { index: params.shot }, ctx)
        : await resolveShotIdx(shots, { id: String(params.shot) }, ctx);
    return {
      grade: shots[idx].adjust ?? {},
      source: `shot:${shots[idx].id ?? idx}`,
      title: params.title ?? shots[idx].name ?? `Shot ${idx}`,
    };
  }
  const got = await ctx.readOrDefault("adjustment");
  const items = got.data?.items ?? [];
  const idx = resolveAdjustItemIdx(items, params);
  return {
    grade: items[idx].grade ?? {},
    source: `adjust:${items[idx].id ?? idx}`,
    title: params.title ?? items[idx].name ?? `Adjust ${idx}`,
  };
};

export const registerR2ColorLutCommands = (registry) => {
  registry.register({
    id: "adjust.match",
    namespace: "adjust",
    summary:
      "Color-match a source frame to a reference frame via Oklab 3-band skin-protected Levenberg-Marquardt",
    effect: "write",
    params: {
      source: { type: "string", required: true },
      ref: { type: "string", required: true },
      at: { type: "number" },
      refAt: { type: "number" },
      crop: { type: ["string", "object"] },
      refCrop: { type: ["string", "object"] },
      target: { type: "string", enum: ["adjust", "shot"], default: "adjust" },
      id: { type: "string" },
      index: { type: "number" },
      from: { type: "time" },
      to: { type: "time" },
      name: { type: "string" },
      skinProtect: { type: "boolean", default: true },
      maxIter: { type: "number", default: 16 },
      apply: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      assertRangePair(params, { label: "adjust.match" });
      const srcPath = resolve(ctx.projectDir, params.source);
      const refPath = resolve(ctx.projectDir, params.ref);
      const srcFrame = decodeFrameRgba(srcPath, { at: params.at, crop: params.crop });
      const refFrame = decodeFrameRgba(refPath, {
        at: params.refAt ?? params.at,
        crop: params.refCrop,
      });

      const solved = solveColorMatchFromRgba(
        srcFrame.rgba,
        srcFrame.width,
        srcFrame.height,
        refFrame.rgba,
        refFrame.width,
        refFrame.height,
        { skinProtect: params.skinProtect, maxIter: params.maxIter },
      );

      if (!params.apply) {
        return { changed: [], result: { applied: false, ...solved } };
      }

      if (params.target === "shot") {
        const got = await ctx.readOrDefault("shots");
        const shots = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
        const idx = await resolveShotIdx(shots, params, ctx);
        shots[idx] = {
          ...shots[idx],
          adjust: deepMerge(shots[idx].adjust ?? {}, solved.grade),
        };
        await ctx.write("shots", got.version, shots);
        return {
          changed: ["shots"],
          result: { applied: true, target: "shot", shotId: shots[idx].id ?? null, index: idx, ...solved },
        };
      }

      const got = await ctx.readOrDefault("adjustment");
      const doc = structuredClone(got.data);
      doc.items ??= [];
      let item;
      let idx;
      if (params.id !== undefined || params.index !== undefined) {
        idx = resolveAdjustItemIdx(doc.items, params);
        doc.items[idx] = {
          ...doc.items[idx],
          grade: deepMerge(doc.items[idx].grade ?? {}, solved.grade),
        };
        item = doc.items[idx];
      } else if (params.from !== undefined && params.to !== undefined) {
        const from = round6(await ctx.resolveTime(params.from, params.clock));
        const to = round6(await ctx.resolveTime(params.to, params.clock));
        if (to <= from) throw new UsageError("adjust.match requires to > from when creating a new clip");
        item = {
          id: randomUUID(),
          name: params.name ?? "Color Match",
          from,
          to,
          track: 0,
          grade: solved.grade,
        };
        doc.items.push(item);
        doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
        idx = doc.items.indexOf(item);
      } else if (doc.items.length > 0) {
        idx = 0;
        doc.items[0] = {
          ...doc.items[0],
          grade: deepMerge(doc.items[0].grade ?? {}, solved.grade),
        };
        item = doc.items[0];
      } else {
        throw new UsageError(
          "No adjustment clips exist; specify from+to to create one, or target=shot",
        );
      }

      await ctx.write("adjustment", got.version, doc);
      return {
        changed: ["adjustment"],
        result: { applied: true, target: "adjust", id: item.id, index: idx, ...solved },
      };
    },
  });

  registry.register({
    id: "adjust.lut.list",
    namespace: "adjust",
    summary: "List imported .cube/.3dl LUTs registered in public/studio-luts",
    effect: "read",
    params: {
      publicDir: { type: "string" },
    },
    async run(params, ctx) {
      const store = openGrades(publicDirFor(ctx, params.publicDir));
      const { luts } = store.list();
      return { changed: [], result: { count: luts.length, luts } };
    },
  });

  registry.register({
    id: "adjust.lut.import",
    namespace: "adjust",
    summary: "Validate and import a .cube or .3dl LUT into public/studio-luts",
    effect: "write",
    params: {
      file: { type: "string", required: true },
      name: { type: "string" },
      publicDir: { type: "string" },
    },
    async run(params, ctx) {
      let absFile;
      try {
        absFile = assertInsideDir(ctx.projectDir, params.file, "LUT file");
      } catch (err) {
        throw new UsageError(err.message);
      }
      if (!existsSync(absFile)) {
        throw new OpError(`LUT file not found: "${absFile}"`, "NOT_FOUND");
      }
      const source = readFileSync(absFile, "utf8");
      const rawName = params.name ?? basename(absFile);
      const ext = extname(rawName).toLowerCase() || extname(absFile).toLowerCase();
      const uploadName = extname(rawName) ? rawName : `${rawName}${ext}`;
      const format = extname(uploadName).slice(1).toLowerCase();
      if (format !== "cube" && format !== "3dl") {
        throw new UsageError("LUT file must have a .cube or .3dl extension");
      }
      const parsed = LutUpload.parse({ name: uploadName, source });
      const pubDir = publicDirFor(ctx, params.publicDir);

      if (ctx.dryRun) {
        const tex = readLUT(parsed.source, format);
        const title = params.name || tex.name || parsed.name;
        tex.dispose();
        const url = `/studio-luts/${createHash("sha256").update(parsed.source).digest("hex")}.${format}`;
        return { changed: [], result: { dryRun: true, lut: { name: title, url } } };
      }

      const store = openGrades(pubDir);
      const lut = store.addLut(parsed);
      return { changed: [], result: { lut } };
    },
  });

  registry.register({
    id: "adjust.lut.remove",
    namespace: "adjust",
    summary: "Remove an imported LUT from public/studio-luts by url or name",
    effect: "write",
    params: {
      url: { type: "string" },
      name: { type: "string" },
      publicDir: { type: "string" },
    },
    async run(params, ctx) {
      const key = params.url ?? params.name;
      if (!key) throw new UsageError("adjust.lut.remove requires url or name");
      const pubDir = publicDirFor(ctx, params.publicDir);
      const store = openGrades(pubDir);
      if (ctx.dryRun) {
        const target = store.list().luts.find((x) => x.url === key || x.name === key);
        if (!target) throw new OpError(`LUT "${key}" not found`, "NOT_FOUND");
        return { changed: [], result: { dryRun: true, removed: true, lut: target } };
      }
      try {
        const res = store.removeLut(key);
        return { changed: [], result: res };
      } catch (err) {
        throw new OpError(err.message, "NOT_FOUND");
      }
    },
  });

  registry.register({
    id: "adjust.exportCube",
    namespace: "adjust",
    summary:
      "Evaluate a grade across a size^3 RGB lattice to export a valid Adobe .cube 3D LUT and list non-LUT spatial FX",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      shot: { type: ["string", "number"] },
      grade: { type: "object" },
      out: { type: "string" },
      size: { type: "number", default: 33 },
      title: { type: "string" },
      publicDir: { type: "string" },
    },
    async run(params, ctx) {
      const target = await resolveGradeTarget(params, ctx);
      const pubDir = publicDirFor(ctx, params.publicDir);
      const exported = exportGradeToCube(target.grade, {
        size: params.size,
        title: params.title ?? target.title,
        publicDir: pubDir,
      });

      let outPath = null;
      if (params.out) {
        if (params.out.includes("\0")) throw new UsageError("Invalid output path");
        try {
          outPath = assertInsideDir(ctx.projectDir, params.out, "Output .cube path");
        } catch (err) {
          throw new UsageError(err.message);
        }
        if (!ctx.dryRun) {
          atomicWriteSync(outPath, exported.cube);
        }
      }

      return {
        changed: [],
        result: {
          source: target.source,
          title: exported.title,
          size: exported.size,
          entryCount: exported.entryCount,
          leftOut: exported.leftOut,
          ...(outPath ? { out: outPath, written: !ctx.dryRun } : { cube: exported.cube }),
        },
      };
    },
  });

  registry.register({
    id: "adjust.preset.list",
    namespace: "adjust",
    summary: "List built-in look presets and saved user presets from adjust-presets.json",
    effect: "read",
    params: {
      publicDir: { type: "string" },
      presetsFile: { type: "string" },
    },
    async run(params, ctx) {
      const store = openGrades(
        publicDirFor(ctx, params.publicDir),
        presetsFileFor(ctx, params.presetsFile),
      );
      const saved = store.list().presets;
      const builtin = LOOK_IDS.map((id) => ({
        id,
        title: LOOKS[id].title,
        tip: LOOKS[id].tip,
      }));
      return {
        changed: [],
        result: {
          builtinCount: builtin.length,
          savedCount: saved.length,
          builtin,
          presets: saved,
        },
      };
    },
  });

  registry.register({
    id: "adjust.preset.save",
    namespace: "adjust",
    summary: "Save a grade from an adjustment clip, shot, or inline object into adjust-presets.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      shot: { type: ["string", "number"] },
      grade: { type: "object" },
      publicDir: { type: "string" },
      presetsFile: { type: "string" },
    },
    async run(params, ctx) {
      const target = await resolveGradeTarget(params, ctx);
      const pubDir = publicDirFor(ctx, params.publicDir);
      const pFile = presetsFileFor(ctx, params.presetsFile);
      const validated = PresetUpload.parse({ name: params.name, grade: target.grade });
      if (ctx.dryRun) {
        if (validated.grade.lut) {
          const lutFile = assertInsideDir(pubDir, validated.grade.lut.url.replace(/^\/+/, ""), "LUT");
          if (!existsSync(lutFile)) {
            throw new OpError(`Referenced LUT not found: "${lutFile}"`, "NOT_FOUND");
          }
        }
        return { changed: [], result: { dryRun: true, name: validated.name, source: target.source } };
      }
      const store = openGrades(pubDir, pFile);
      const saved = store.savePreset(validated.name, validated.grade);
      return { changed: [], result: { ...saved, source: target.source } };
    },
  });

  registry.register({
    id: "adjust.preset.delete",
    namespace: "adjust",
    summary: "Delete a saved grade preset from adjust-presets.json by id or name",
    effect: "write",
    params: {
      id: { type: "string" },
      name: { type: "string" },
      publicDir: { type: "string" },
      presetsFile: { type: "string" },
    },
    async run(params, ctx) {
      const key = params.id ?? params.name;
      if (!key) throw new UsageError("adjust.preset.delete requires id or name");
      const store = openGrades(
        publicDirFor(ctx, params.publicDir),
        presetsFileFor(ctx, params.presetsFile),
      );
      if (ctx.dryRun) {
        const list = store.list().presets;
        const found = list.find((p) => p.id === key) ?? list.find((p) => p.name === key);
        if (!found) throw new OpError(`Preset "${key}" not found`, "NOT_FOUND");
        return { changed: [], result: { dryRun: true, deleted: true, id: found.id, name: found.name } };
      }
      try {
        const res = store.deletePreset(key);
        return { changed: [], result: res };
      } catch (err) {
        throw new OpError(err.message, "NOT_FOUND");
      }
    },
  });

  registry.register({
    id: "adjust.reset",
    namespace: "adjust",
    summary: "Reset grade fields on an adjustment clip while preserving timing and custom fields",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      fields: { type: "array" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("adjustment");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const idx = resolveAdjustItemIdx(items, params);
      const cur = items[idx];
      let nextGrade;
      const resetFields = [];
      if (Array.isArray(params.fields) && params.fields.length > 0) {
        nextGrade = structuredClone(cur.grade ?? {});
        for (const f of params.fields) {
          if (!ADJUST_RESET_FIELDS.includes(f)) {
            throw new UsageError(
              `Unknown adjust reset field "${f}"; expected one of [${ADJUST_RESET_FIELDS.join(", ")}]`,
            );
          }
          if (Object.hasOwn(nextGrade, f)) {
            delete nextGrade[f];
            resetFields.push(f);
          }
        }
      } else {
        for (const f of ADJUST_RESET_FIELDS) {
          if (Object.hasOwn(cur.grade ?? {}, f)) resetFields.push(f);
        }
        nextGrade = {};
      }
      items[idx] = { ...cur, grade: nextGrade };
      await ctx.write("adjustment", got.version, doc);
      return {
        changed: ["adjustment"],
        result: { id: cur.id, index: idx, resetFields, item: items[idx] },
      };
    },
  });

  registry.register({
    id: "shots.reset",
    namespace: "shots",
    summary: "Reset optional fields on a shot while preserving id, t, name, stageId, and custom fields",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      fields: { type: "array" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("shots");
      const rows = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const idx = await resolveShotIdx(rows, params, ctx);
      const cur = { ...rows[idx] };
      const targetFields =
        Array.isArray(params.fields) && params.fields.length > 0 ? params.fields : SHOT_RESET_FIELDS;
      const resetFields = [];
      for (const f of targetFields) {
        if (!SHOT_RESET_FIELDS.includes(f)) {
          throw new UsageError(
            `Unknown shot reset field "${f}"; expected one of [${SHOT_RESET_FIELDS.join(", ")}]`,
          );
        }
        if (Object.hasOwn(cur, f)) {
          delete cur[f];
          resetFields.push(f);
        }
      }
      rows[idx] = cur;
      await ctx.write("shots", got.version, rows);
      return {
        changed: resetFields.length ? ["shots"] : [],
        result: { id: cur.id ?? null, index: idx, resetFields, shot: cur },
      };
    },
  });

  registry.register({
    id: "shots.transition.defaults.set",
    namespace: "shots",
    summary: "Set film-wide default cut transitions and audio/text fades in .studio/defaults.json",
    effect: "write",
    params: {
      fx: { type: "string" },
      len: { type: "number" },
      ease: { type: ["string", "array"] },
      audioFadeIn: { type: "number" },
      audioFadeOut: { type: "number" },
      textIn: { type: "object" },
      textOut: { type: "object" },
    },
    async run(params, ctx) {
      if (params.len !== undefined && (!Number.isFinite(params.len) || params.len <= 0)) {
        throw new UsageError("shots.transition.defaults.set requires len > 0");
      }
      if (params.audioFadeIn !== undefined && (!Number.isFinite(params.audioFadeIn) || params.audioFadeIn < 0)) {
        throw new UsageError("shots.transition.defaults.set requires audioFadeIn >= 0");
      }
      if (params.audioFadeOut !== undefined && (!Number.isFinite(params.audioFadeOut) || params.audioFadeOut < 0)) {
        throw new UsageError("shots.transition.defaults.set requires audioFadeOut >= 0");
      }
      const defaultsPath = assertInsideDir(
        ctx.projectDir,
        join(".studio", "defaults.json"),
        "Defaults file",
      );
      let current = {};
      if (existsSync(defaultsPath)) {
        const parsed = assertSafeJsonValue(
          JSON.parse(stripBom(readFileSync(defaultsPath, "utf8"))),
          0,
          ".studio/defaults.json",
        );
        if (isPlainObject(parsed)) current = parsed;
      }
      const next = structuredClone(current);
      if (params.fx !== undefined) next.fx = params.fx;
      if (params.len !== undefined) next.len = params.len;
      if (params.ease !== undefined) next.ease = structuredClone(params.ease);
      if (params.audioFadeIn !== undefined) next.audioFadeIn = params.audioFadeIn;
      if (params.audioFadeOut !== undefined) next.audioFadeOut = params.audioFadeOut;
      if (params.textIn !== undefined) next.textIn = structuredClone(params.textIn);
      if (params.textOut !== undefined) next.textOut = structuredClone(params.textOut);
      if (!ctx.dryRun) {
        atomicWriteJsonSync(defaultsPath, next, { compact: false });
      }
      return {
        changed: [],
        result: {
          file: defaultsPath,
          written: !ctx.dryRun,
          defaults: next,
        },
      };
    },
  });
};
