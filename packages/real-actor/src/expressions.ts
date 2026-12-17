import * as THREE from "three";

import {
  ensureFaceMorphs,
  isSharedGeometry,
  makeShallowGeometry,
  markSharedGeometry,
  registerDerivedGeometry,
} from "./person";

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
  "determined",
  "effort",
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
  determined: {
    ...bilateral("browDown", 0.55),
    ...bilateral("eyeSquint", 0.35),
    ...bilateral("mouthPress", 0.45),
    jawForward: 0.18,
    ...bilateral("noseSneer", 0.12),
  },
  effort: {
    ...bilateral("browDown", 0.68),
    ...bilateral("eyeSquint", 0.62),
    ...bilateral("noseSneer", 0.38),
    ...bilateral("mouthPress", 0.52),
    ...bilateral("mouthStretch", 0.34),
    ...bilateral("cheekSquint", 0.42),
    jawOpen: 0.16,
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

export const MAKEHUMAN_MAX_JAW_OPEN = 0.55;
export const MAKEHUMAN_MAX_MOUTH_COMBINED = 0.85;

export interface BlendExpressionsOptions {
  safeMakeHuman?: boolean;
  maxCombined?: number;
}

export interface ComposeFaceOptions {
  safeMakeHuman: boolean;
  maxCombined?: number;
}

export function clampMakeHumanMouth(
  weights: FaceWeights,
  maxCombined = MAKEHUMAN_MAX_MOUTH_COMBINED,
): FaceWeights {
  const limit = clamp01(maxCombined);
  const out: FaceWeights = {};
  for (const [key, value] of Object.entries(weights)) {
    const v = clamp01(value);
    if (v > 0) out[key] = v;
  }
  const maxJaw = Math.min(MAKEHUMAN_MAX_JAW_OPEN, limit);
  if (out.jawOpen !== undefined && out.jawOpen > maxJaw) {
    if (maxJaw > 0) out.jawOpen = maxJaw;
    else delete out.jawOpen;
  }
  const jaw = out.jawOpen ?? 0;
  const stretchL = out.mouthStretchLeft ?? 0;
  const stretchR = out.mouthStretchRight ?? 0;
  const maxStretch = Math.max(stretchL, stretchR);
  const allowedStretch = Math.max(0, limit - jaw);
  if (maxStretch > allowedStretch && maxStretch > 1e-6) {
    const scale = allowedStretch / maxStretch;
    if (out.mouthStretchLeft !== undefined) {
      const next = out.mouthStretchLeft * scale;
      if (next > 0) out.mouthStretchLeft = next;
      else delete out.mouthStretchLeft;
    }
    if (out.mouthStretchRight !== undefined) {
      const next = out.mouthStretchRight * scale;
      if (next > 0) out.mouthStretchRight = next;
      else delete out.mouthStretchRight;
    }
  }
  return out;
}

export function blendExpressions(
  a: ExpressionPresetId | FaceWeights,
  b: ExpressionPresetId | FaceWeights,
  t: number,
  opts?: BlendExpressionsOptions,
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
  return opts?.safeMakeHuman ? clampMakeHumanMouth(out, opts.maxCombined) : out;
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

function isComposeFaceOptions(
  layer: ExpressionPresetId | FaceWeights | ComposeFaceOptions,
): layer is ComposeFaceOptions {
  return (
    typeof layer === "object" &&
    layer !== null &&
    typeof (layer as ComposeFaceOptions).safeMakeHuman === "boolean"
  );
}

export function composeFace(
  ...layers: (ExpressionPresetId | FaceWeights | ComposeFaceOptions | null | undefined)[]
): FaceWeights {
  const raw: FaceWeights = {};
  let safeMakeHuman = false;
  let maxCombined: number | undefined;
  for (const layer of layers) {
    if (!layer) continue;
    if (isComposeFaceOptions(layer)) {
      safeMakeHuman = layer.safeMakeHuman;
      if (layer.maxCombined !== undefined) maxCombined = layer.maxCombined;
      continue;
    }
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

  return safeMakeHuman ? clampMakeHumanMouth(out, maxCombined) : out;
}

const GRIN_CORNER = { x: 0.0247, y: 0.799 };
const GRIN_MOUTH_SHAPES = [
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthUpperUpLeft",
  "mouthUpperUpRight",
  "mouthLowerDownLeft",
  "mouthLowerDownRight",
  "cheekPuff",
] as const;
const GRIN_LIFTED_SHAPES = ["mouthUpperUpLeft", "mouthUpperUpRight"] as const;

function grinBell(x: number): number {
  return Math.exp(-x * x);
}

function computeGrinBentNormals(
  g: THREE.BufferGeometry,
  shape: THREE.BufferAttribute,
): THREE.BufferAttribute {
  const count = shape.count;
  const at = g.getAttribute("position");
  const evalNormals = (bend: number) => {
    const flat = new THREE.BufferGeometry();
    if (g.getIndex()) flat.setIndex(g.getIndex());
    const p = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        p[i * 3 + k] = at.getComponent(i, k) + bend * shape.getComponent(i, k);
      }
    }
    flat.setAttribute("position", new THREE.BufferAttribute(p, 3));
    flat.computeVertexNormals();
    const arr = (flat.getAttribute("normal").array as Float32Array).slice();
    flat.dispose();
    return arr;
  };
  const before = evalNormals(0);
  const after = evalNormals(1);
  const delta = new Float32Array(after.length);
  for (let i = 0; i < after.length; i++) {
    delta[i] = after[i]! - before[i]!;
  }
  return new THREE.BufferAttribute(delta, 3);
}

function buildGrinMorph(
  g: THREE.BufferGeometry,
  named: Record<string, number>,
): number {
  const at = g.getAttribute("position");
  const shapes = g.morphAttributes.position!;
  const p = new THREE.Vector3();
  const reach = (names: readonly string[], i: number) => {
    let far = 0;
    for (const n of names) {
      const idx = named[n];
      if (idx === undefined) continue;
      const attr = shapes[idx];
      if (!attr) continue;
      const len = p.fromBufferAttribute(attr, i).length();
      if (len > far) far = len;
    }
    return far;
  };

  const moved = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    const soft = THREE.MathUtils.smoothstep(reach(GRIN_MOUTH_SHAPES, i), 0, 0.0006);
    if (!soft) continue;
    const lip = Math.min(1, reach(GRIN_LIFTED_SHAPES, i) / 0.005);
    p.fromBufferAttribute(at, i);
    const out = Math.abs(p.x) / GRIN_CORNER.x;
    const a = Math.min(1, out);
    const side = out > 1 ? grinBell((out - 1) / 0.85) : 1;
    const tall = grinBell((p.y - GRIN_CORNER.y) / (p.y > GRIN_CORNER.y ? 0.021 : 0.016));
    const cheek = grinBell(
      Math.hypot((Math.abs(p.x) - 0.04) / 0.016, (p.y - 0.825) / 0.016),
    );
    const k = side * tall;
    moved[i * 3] = soft * Math.sign(p.x) * 0.0065 * a * k;
    moved[i * 3 + 1] =
      soft * (0.0075 * a ** 2 * k + 0.0032 * lip * (1 - a * a) + 0.002 * cheek);
    moved[i * 3 + 2] = soft * (-0.003 * a * a * k + 0.0025 * cheek);
  }

  const shape = new THREE.BufferAttribute(moved, 3);
  g.morphAttributes.position = [...shapes, shape];
  if (g.morphAttributes.normal) {
    g.morphAttributes.normal = [...g.morphAttributes.normal, computeGrinBentNormals(g, shape)];
  }
  return shapes.length;
}

const grinGeometryCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

export function addGrin(target: THREE.Mesh | THREE.Object3D): number {
  ensureFaceMorphs(target);
  let addedCount = 0;
  const applyMesh = (mesh: THREE.Mesh) => {
    let g = mesh.geometry;
    const named = mesh.morphTargetDictionary;
    if (!named || !g.morphAttributes.position) return;
    if (
      g.userData.grin === undefined &&
      !GRIN_MOUTH_SHAPES.some((n) => named[n] !== undefined)
    ) {
      return;
    }
    if (g.userData.grin === undefined) {
      if (isSharedGeometry(g)) {
        let grinGeo = grinGeometryCache.get(g);
        if (!grinGeo) {
          grinGeo = makeShallowGeometry(g, true);
          grinGeo.userData.grin = buildGrinMorph(grinGeo, named);
          markSharedGeometry(grinGeo);
          registerDerivedGeometry(g, grinGeo);
          grinGeometryCache.set(g, grinGeo);
        }
        mesh.geometry = grinGeo;
        g = grinGeo;
      } else {
        g.userData.grin = buildGrinMorph(g, named);
      }
    }
    const grinIdx = g.userData.grin as number;
    named.grin = grinIdx;
    const targetCount = g.morphAttributes.position?.length ?? grinIdx + 1;
    mesh.morphTargetInfluences ??= [];
    while (mesh.morphTargetInfluences.length < targetCount) {
      mesh.morphTargetInfluences.push(0);
    }
    addedCount++;
  };

  if (target instanceof THREE.Mesh && target.children.length === 0) {
    applyMesh(target);
    return addedCount;
  }
  target.traverse((obj) => {
    if (obj instanceof THREE.Mesh) applyMesh(obj);
  });
  return addedCount;
}
