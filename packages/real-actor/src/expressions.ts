export type FaceWeights = Record<string, number>;

export const EXPRESSION_PRESET_IDS = [
  "neutral",
  "calm",
  "smile",
  "grin",
  "laugh",
  "mischief",
  "focus",
  "surprised",
  "shock",
  "fear",
  "panic",
  "sad",
  "grief",
  "angry",
  "grit",
  "disgust",
  "wince",
  "tired",
  "exhausted",
  "drowsy",
  "skeptical",
  "relief",
  "pleading",
  "holdBreath",
  "gasp",
  "squint",
] as const;

export type ExpressionPresetId = (typeof EXPRESSION_PRESET_IDS)[number];

export interface ChatterVisemeOptions {
  active?: number;
  rate?: number;
  seed?: number;
  jawScale?: number;
}

const CHATTER_VISEMES = [
  "viseme_aa",
  "viseme_O",
  "viseme_E",
  "viseme_SS",
  "viseme_nn",
  "viseme_PP",
  "viseme_I",
  "viseme_DD",
] as const;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function clampSigned(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(-1, value));
}

export function bilateral(baseName: string, value: number): FaceWeights {
  const clamped = clamp01(value);
  return { [`${baseName}Left`]: clamped, [`${baseName}Right`]: clamped };
}

export const ARKIT_EXPRESSIONS: Readonly<Record<ExpressionPresetId, Readonly<FaceWeights>>> = {
  neutral: {},
  calm: {
    ...bilateral("mouthSmile", 0.14),
    ...bilateral("eyeSquint", 0.1),
    browInnerUp: 0.08,
  },
  smile: {
    ...bilateral("mouthSmile", 0.52),
    ...bilateral("cheekSquint", 0.28),
    ...bilateral("eyeSquint", 0.22),
    ...bilateral("mouthDimple", 0.15),
  },
  grin: {
    ...bilateral("mouthSmile", 0.78),
    ...bilateral("cheekSquint", 0.48),
    ...bilateral("eyeSquint", 0.35),
    ...bilateral("mouthDimple", 0.25),
    jawOpen: 0.12,
  },
  laugh: {
    ...bilateral("mouthSmile", 0.85),
    ...bilateral("eyeSquint", 0.58),
    ...bilateral("cheekSquint", 0.6),
    ...bilateral("mouthUpperUp", 0.35),
    ...bilateral("mouthLowerDown", 0.3),
    jawOpen: 0.45,
  },
  mischief: {
    ...bilateral("mouthSmile", 0.55),
    ...bilateral("eyeSquint", 0.35),
    ...bilateral("browDown", 0.2),
    jawOpen: 0.06,
  },
  focus: {
    ...bilateral("browDown", 0.42),
    ...bilateral("eyeSquint", 0.32),
    ...bilateral("mouthPress", 0.28),
  },
  surprised: {
    browInnerUp: 0.78,
    ...bilateral("browOuterUp", 0.68),
    ...bilateral("eyeWide", 0.7),
    jawOpen: 0.38,
  },
  shock: {
    browInnerUp: 0.9,
    ...bilateral("browOuterUp", 0.8),
    ...bilateral("eyeWide", 0.88),
    ...bilateral("mouthStretch", 0.25),
    jawOpen: 0.55,
  },
  fear: {
    browInnerUp: 0.85,
    ...bilateral("browOuterUp", 0.45),
    ...bilateral("eyeWide", 0.75),
    ...bilateral("mouthStretch", 0.4),
    ...bilateral("mouthFrown", 0.3),
    jawOpen: 0.28,
  },
  panic: {
    browInnerUp: 0.92,
    ...bilateral("browOuterUp", 0.52),
    ...bilateral("eyeWide", 0.82),
    ...bilateral("mouthStretch", 0.48),
    jawOpen: 0.38,
  },
  sad: {
    browInnerUp: 0.65,
    ...bilateral("mouthFrown", 0.45),
    ...bilateral("mouthPress", 0.22),
    ...bilateral("eyeSquint", 0.15),
  },
  grief: {
    browInnerUp: 0.9,
    ...bilateral("browDown", 0.25),
    ...bilateral("mouthFrown", 0.68),
    ...bilateral("eyeSquint", 0.55),
    ...bilateral("mouthLowerDown", 0.25),
    jawOpen: 0.16,
  },
  angry: {
    ...bilateral("browDown", 0.88),
    ...bilateral("noseSneer", 0.55),
    ...bilateral("mouthFrown", 0.35),
    ...bilateral("mouthPress", 0.45),
    ...bilateral("eyeSquint", 0.35),
    jawOpen: 0.14,
  },
  grit: {
    ...bilateral("eyeSquint", 0.85),
    ...bilateral("browDown", 0.92),
    ...bilateral("cheekSquint", 0.65),
    ...bilateral("mouthStretch", 0.75),
    ...bilateral("mouthUpperUp", 0.5),
    ...bilateral("noseSneer", 0.7),
    jawOpen: 0.1,
  },
  disgust: {
    ...bilateral("noseSneer", 0.82),
    ...bilateral("browDown", 0.55),
    ...bilateral("mouthUpperUp", 0.48),
    ...bilateral("mouthFrown", 0.42),
    ...bilateral("eyeSquint", 0.4),
    jawOpen: 0.08,
  },
  wince: {
    ...bilateral("browDown", 0.78),
    browInnerUp: 0.65,
    ...bilateral("eyeSquint", 0.85),
    ...bilateral("cheekSquint", 0.5),
    ...bilateral("mouthFrown", 0.62),
    ...bilateral("mouthStretch", 0.52),
    ...bilateral("noseSneer", 0.38),
    jawOpen: 0.12,
  },
  tired: {
    ...bilateral("eyeBlink", 0.35),
    ...bilateral("eyeSquint", 0.25),
    browInnerUp: 0.28,
    ...bilateral("mouthFrown", 0.2),
    jawOpen: 0.05,
  },
  exhausted: {
    ...bilateral("eyeBlink", 0.52),
    ...bilateral("eyeSquint", 0.35),
    browInnerUp: 0.45,
    ...bilateral("mouthFrown", 0.32),
    ...bilateral("mouthStretch", 0.2),
    jawOpen: 0.22,
  },
  drowsy: {
    ...bilateral("eyeBlink", 0.68),
    ...bilateral("eyeLookDown", 0.25),
    ...bilateral("mouthPress", 0.15),
  },
  skeptical: {
    browDownLeft: 0.62,
    browOuterUpRight: 0.58,
    ...bilateral("eyeSquint", 0.25),
    mouthSmileRight: 0.22,
    mouthPressLeft: 0.35,
  },
  relief: {
    browInnerUp: 0.5,
    ...bilateral("eyeBlink", 0.32),
    ...bilateral("mouthSmile", 0.28),
    jawOpen: 0.18,
  },
  pleading: {
    browInnerUp: 0.95,
    ...bilateral("eyeWide", 0.35),
    ...bilateral("mouthFrown", 0.42),
    ...bilateral("mouthPress", 0.2),
    mouthPucker: 0.18,
  },
  holdBreath: {
    cheekPuff: 0.95,
    ...bilateral("mouthPress", 0.9),
    ...bilateral("eyeSquint", 0.6),
    browInnerUp: 0.65,
    ...bilateral("browDown", 0.28),
    mouthClose: 0.45,
  },
  gasp: {
    browInnerUp: 0.95,
    ...bilateral("eyeWide", 0.86),
    ...bilateral("mouthStretch", 0.42),
    ...bilateral("mouthUpperUp", 0.26),
    jawOpen: 0.52,
  },
  squint: {
    ...bilateral("eyeSquint", 0.82),
    ...bilateral("cheekSquint", 0.45),
    ...bilateral("browDown", 0.52),
    ...bilateral("noseSneer", 0.28),
  },
};

function resolveWeights(expr: ExpressionPresetId | FaceWeights): Readonly<FaceWeights> {
  if (typeof expr !== "string") return expr;
  const preset = ARKIT_EXPRESSIONS[expr];
  if (!preset) {
    throw new Error(
      `unknown expression preset "${expr}"; expected one of ${EXPRESSION_PRESET_IDS.join(", ")}`,
    );
  }
  return preset;
}

export function scaleExpression(weights: FaceWeights, scale: number): FaceWeights {
  if (!Number.isFinite(scale) || scale <= 0) return {};
  const out: FaceWeights = {};
  for (const [name, value] of Object.entries(weights)) {
    const scaled = clamp01(value * scale);
    if (scaled > 0) out[name] = scaled;
  }
  return out;
}

export function blendExpressions(
  a: ExpressionPresetId | FaceWeights,
  b: ExpressionPresetId | FaceWeights,
  t: number,
): FaceWeights {
  const u = clamp01(t);
  const wa = resolveWeights(a);
  const wb = resolveWeights(b);
  const keys = new Set([...Object.keys(wa), ...Object.keys(wb)]);
  const out: FaceWeights = {};
  for (const key of keys) {
    const blended = clamp01((wa[key] ?? 0) * (1 - u) + (wb[key] ?? 0) * u);
    if (blended > 0) out[key] = blended;
  }
  return out;
}

export function gazeWeights(yawNorm: number, pitchNorm: number): FaceWeights {
  const yaw = clampSigned(yawNorm);
  const pitch = clampSigned(pitchNorm);
  const out: FaceWeights = {};

  if (yaw < 0) {
    out.eyeLookOutLeft = -yaw;
    out.eyeLookInRight = -yaw;
  } else if (yaw > 0) {
    out.eyeLookInLeft = yaw;
    out.eyeLookOutRight = yaw;
  }

  if (pitch > 0) {
    out.eyeLookUpLeft = pitch;
    out.eyeLookUpRight = pitch;
  } else if (pitch < 0) {
    out.eyeLookDownLeft = -pitch;
    out.eyeLookDownRight = -pitch;
  }

  return out;
}

function hashStep(n: number, seed: number): number {
  let x = (n + Math.imul(seed | 0, 0x9e3779b1)) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

export function chatterVisemes(t: number, opts: ChatterVisemeOptions = {}): FaceWeights {
  const active = clamp01(opts.active ?? 1);
  if (active <= 0 || !Number.isFinite(t)) return {};

  const rate = Number.isFinite(opts.rate) && (opts.rate ?? 0) > 0 ? opts.rate! : 7;
  const seed = Math.trunc(opts.seed ?? 0);
  const jawScale = clamp01(opts.jawScale ?? 0.18);

  const cycle = t * rate + (seed & 0xff) * 0.03125;
  const beat = Math.floor(cycle);
  const frac = cycle - beat;
  const open = 0.5 - 0.5 * Math.cos(frac * Math.PI * 2);
  const phraseWave = Math.sin(t * 1.7 + seed * 1.13);
  const phrase = phraseWave > 0.78 ? 0.15 : 1;

  const visemeIdx = hashStep(beat, seed) % CHATTER_VISEMES.length;
  const visemeName = CHATTER_VISEMES[visemeIdx]!;
  const visemeWeight = clamp01(active * phrase * 0.55 * open);
  const jawWeight = clamp01(active * phrase * jawScale * open);

  const out: FaceWeights = {};
  if (visemeWeight > 0) out[visemeName] = visemeWeight;
  if (jawWeight > 0) out.jawOpen = jawWeight;
  return out;
}

export function composeFace(
  ...layers: (ExpressionPresetId | FaceWeights | null | undefined)[]
): FaceWeights {
  const raw: FaceWeights = {};
  for (const layer of layers) {
    if (!layer) continue;
    const weights = resolveWeights(layer);
    for (const [key, value] of Object.entries(weights)) {
      if (!Number.isFinite(value)) continue;
      raw[key] = (raw[key] ?? 0) + value;
    }
  }

  const out: FaceWeights = {};
  for (const [key, value] of Object.entries(raw)) {
    const clamped = clamp01(value);
    if (clamped > 0) out[key] = clamped;
  }

  const jawOpen = out.jawOpen ?? 0;
  if (jawOpen > 0.1 && out.mouthClose !== undefined) {
    const damp = clamp01(1 - (jawOpen - 0.1) / 0.65);
    const damped = out.mouthClose * damp;
    if (damped > 0) {
      out.mouthClose = damped;
    } else {
      delete out.mouthClose;
    }
  }

  if (out.eyeBlinkLeft !== undefined && out.eyeWideLeft !== undefined) {
    const damped = out.eyeWideLeft * clamp01(1 - out.eyeBlinkLeft);
    if (damped > 0) out.eyeWideLeft = damped;
    else delete out.eyeWideLeft;
  }
  if (out.eyeBlinkRight !== undefined && out.eyeWideRight !== undefined) {
    const damped = out.eyeWideRight * clamp01(1 - out.eyeBlinkRight);
    if (damped > 0) out.eyeWideRight = damped;
    else delete out.eyeWideRight;
  }

  return out;
}
