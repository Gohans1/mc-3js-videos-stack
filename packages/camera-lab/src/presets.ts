import BezierEasing from "bezier-easing";
import { distanceToFill, dollyZoom, fovOf, mmOf } from "film-kit/lens";

import type {
  CameraSample,
  CategoryId,
  CategoryMeta,
  ParamDef,
  ParamKey,
  PresetId,
  ResolvedParams,
  ShotPreset,
  VelocitySample,
} from "./types";

export const STAGE_ZONES = {
  maya: {
    base: [0, 0, 0] as const,
    height: 1.72,
    eyeY: 1.58,
    chestY: 1.38,
    waistY: 1.05,
    centerY: 0.86,
    walkXMin: -3.2,
    walkXMax: 3.2,
  },
  leo: {
    pos: [1.35, 0, 0.9] as const,
    height: 1.78,
    eyeY: 1.64,
    chestY: 1.44,
    centerY: 0.89,
  },
  pedestal: {
    pos: [-0.85, 0, 2.2] as const,
    topY: 0.88,
    watchCenter: [-0.85, 0.92, 2.2] as const,
    watchRadius: 0.11,
  },
  archway: {
    pos: [0, 0, 4.5] as const,
    width: 3.2,
    height: 3.0,
  },
  colonnade: {
    zStart: -3,
    zEnd: -21,
    xOffset: 3.2,
    countPerSide: 7,
  },
  matchRing: {
    center: [0, 6.8, -1.5] as const,
    radius: 0.65,
  },
} as const;

export const CATEGORIES: readonly CategoryMeta[] = [
  { id: "angle", label: "Angles", shortLabel: "Angles", order: 0 },
  { id: "size", label: "Sizes", shortLabel: "Sizes", order: 1 },
  { id: "framing", label: "Framing", shortLabel: "Frame", order: 2 },
  { id: "motion", label: "Motion", shortLabel: "Motion", order: 3 },
  { id: "speed", label: "Speeds", shortLabel: "Speeds", order: 4 },
  { id: "lens", label: "Lenses", shortLabel: "Lenses", order: 5 },
] as const;

export const PARAM_DEFS: Record<ParamKey, ParamDef> = {
  fov: {
    key: "fov",
    label: "FOV",
    unit: "deg",
    min: 10,
    max: 90,
    step: 0.5,
    defaultValue: 32,
    precision: 1,
  },
  distance: {
    key: "distance",
    label: "Distance",
    unit: "m",
    min: 0.6,
    max: 16,
    step: 0.1,
    defaultValue: 3.6,
    precision: 1,
  },
  height: {
    key: "height",
    label: "Height",
    unit: "m",
    min: 0.15,
    max: 7,
    step: 0.05,
    defaultValue: 1.58,
    precision: 2,
  },
  roll: {
    key: "roll",
    label: "Roll",
    unit: "deg",
    min: -45,
    max: 45,
    step: 1,
    defaultValue: 0,
    precision: 0,
  },
  speed: {
    key: "speed",
    label: "Intensity",
    unit: "x",
    min: 0.25,
    max: 2.5,
    step: 0.05,
    defaultValue: 1,
    precision: 2,
  },
  focusDist: {
    key: "focusDist",
    label: "Focus",
    unit: "m",
    min: 0.4,
    max: 14,
    step: 0.05,
    defaultValue: 3.6,
    precision: 2,
  },
  aperture: {
    key: "aperture",
    label: "Aperture",
    unit: "f/",
    min: 1.2,
    max: 16,
    step: 0.2,
    defaultValue: 5.6,
    precision: 1,
  },
  shake: {
    key: "shake",
    label: "Shake",
    unit: "x",
    min: 0,
    max: 2.5,
    step: 0.05,
    defaultValue: 1,
    precision: 2,
  },
  intensity: {
    key: "intensity",
    label: "Range",
    unit: "x",
    min: 0.2,
    max: 2,
    step: 0.05,
    defaultValue: 1,
    precision: 2,
  },
};

const BASE_DEFAULTS: ResolvedParams = {
  fov: PARAM_DEFS.fov.defaultValue,
  distance: PARAM_DEFS.distance.defaultValue,
  height: PARAM_DEFS.height.defaultValue,
  roll: PARAM_DEFS.roll.defaultValue,
  speed: PARAM_DEFS.speed.defaultValue,
  focusDist: PARAM_DEFS.focusDist.defaultValue,
  aperture: PARAM_DEFS.aperture.defaultValue,
  shake: PARAM_DEFS.shake.defaultValue,
  intensity: PARAM_DEFS.intensity.defaultValue,
};

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const mayaWorldX = (actorProgress: number): number =>
  actorProgress <= 0 ? 0 : lerp(STAGE_ZONES.maya.walkXMin, STAGE_ZONES.maya.walkXMax, clamp01(actorProgress));

const easeInOutFn = BezierEasing(0.42, 0, 0.58, 1);
const whipEaseFn = BezierEasing(0.72, 0, 0.2, 1.08);
const settleOutFn = BezierEasing(0.2, 0.58, 0.48, 0.89);

const sampleDerivative = (fn: (t: number) => number, t: number): number => {
  const dt = 0.004;
  const a = clamp01(t - dt);
  const b = clamp01(t + dt);
  const span = b - a;
  return span > 0 ? Math.abs(fn(b) - fn(a)) / span : 0;
};

const setOut = (
  out: CameraSample,
  px: number,
  py: number,
  pz: number,
  tx: number,
  ty: number,
  tz: number,
  fov: number,
  rollDeg = 0,
  focusDist = Math.hypot(px - tx, py - ty, pz - tz),
  fstop = 5.6,
  blurX = 0,
  blurY = 0,
  cutFlash = 0,
  speedNorm = 0,
  actorProgress = 0,
  sceneMode: "stage" | "match-ring" = "stage",
  hideHeroHead = false,
  showPovHands = false,
): void => {
  out.pos[0] = px;
  out.pos[1] = py;
  out.pos[2] = pz;
  out.target[0] = tx;
  out.target[1] = ty;
  out.target[2] = tz;
  out.fov = clamp(fov, 6, 110);
  out.rollDeg = rollDeg;
  out.focusDist = Math.max(0.25, focusDist);
  out.fstop = clamp(fstop, 1.2, 22);
  out.motionBlur[0] = blurX;
  out.motionBlur[1] = blurY;
  out.cutFlash = clamp01(cutFlash);
  out.speedNorm = clamp01(speedNorm);
  out.actorProgress = actorProgress;
  out.sceneMode = sceneMode;
  out.hideHeroHead = hideHeroHead;
  out.showPovHands = showPovHands;
};

const ONE_TAKE_POS: readonly (readonly [number, number, number])[] = [
  [0, 1.55, 6.4],
  [0, 1.5, 4.5],
  [-0.95, 1.25, 2.8],
  [0.75, 1.5, 1.9],
  [1.95, 1.68, 0.25],
  [0.35, 3.6, -2.4],
];

const ONE_TAKE_TGT: readonly (readonly [number, number, number])[] = [
  [0, 1.35, 0],
  [0, 1.25, 0.5],
  [-0.4, 1.15, 1.2],
  [0.45, 1.48, 0.3],
  [0.4, 1.46, 0.3],
  [0.2, 1.3, 0.2],
];

const evalCatmull = (
  pts: readonly (readonly [number, number, number])[],
  u: number,
): [number, number, number] => {
  const n = pts.length - 1;
  const scaled = clamp01(u) * n;
  const i = Math.min(n - 1, Math.floor(scaled));
  const f = scaled - i;
  const p0 = pts[Math.max(0, i - 1)]!;
  const p1 = pts[i]!;
  const p2 = pts[Math.min(n, i + 1)]!;
  const p3 = pts[Math.min(n, i + 2)]!;
  const f2 = f * f;
  const f3 = f2 * f;
  const c = (a: number, b: number, cVal: number, d: number) =>
    0.5 *
    (2 * b +
      (-a + cVal) * f +
      (2 * a - 5 * b + 4 * cVal - d) * f2 +
      (-a + 3 * b - 3 * cVal + d) * f3);
  return [c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1]), c(p0[2], p1[2], p2[2], p3[2])];
};

const speedRampMap = (t: number, intensity: number): { u: number; vel: number } => {
  const k = clamp(intensity, 0.2, 2);
  const w1 = 0.35;
  const w2 = 0.65;
  if (t <= w1) {
    const u = (t / w1) * 0.2;
    return { u, vel: 0.2 / w1 };
  }
  if (t >= w2) {
    const u = 0.8 + ((t - w2) / (1 - w2)) * 0.2;
    return { u, vel: 0.2 / (1 - w2) };
  }
  const local = (t - w1) / (w2 - w1);
  const eased = easeInOutFn(local);
  const u = 0.2 + eased * 0.6;
  const dv = sampleDerivative(easeInOutFn, local) * (0.6 / (w2 - w1));
  return { u, vel: dv * k };
};

const evalSizeShot = (
  t01: number,
  p: ResolvedParams,
  out: CameraSample,
  fill: number,
  targetY: number,
  subjectHeight: number,
  breathAmp = 0.04,
): void => {
  const dist = distanceToFill(subjectHeight, fill, p.fov);
  const breath = Math.sin(t01 * Math.PI * 2) * breathAmp;
  setOut(out, 0, p.height + breath * 0.3, dist + breath, 0, targetY, 0, p.fov, 0, dist, p.aperture);
};

export const PRESETS: readonly ShotPreset[] = [
  {
    id: "top-down",
    category: "angle",
    label: "Top-Down",
    badge: "90°",
    glyph: "top-down",
    compareWith: "high-angle",
    guides: ["center", "safe"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["height", "fov", "roll"],
    defaults: { height: 5.8, fov: 36, roll: 0 },
    directorPrompt: (p) =>
      `Top-down 90° bird's-eye overhead at ${p.height.toFixed(1)}m, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const drift = Math.sin(t * Math.PI * 2) * 0.25;
      setOut(out, drift, p.height, 0.02, 0, 0.9, 0, p.fov, p.roll, p.height - 0.9, 5.6, 0, 0, 0, 0.15);
    },
  },
  {
    id: "high-angle",
    category: "angle",
    label: "High Angle",
    badge: "+35°",
    glyph: "high-angle",
    compareWith: "low-angle",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["height", "distance", "fov"],
    defaults: { height: 3.1, distance: 3.4, fov: 32 },
    directorPrompt: (p) =>
      `High-angle +35° looking down on Maya (${p.height.toFixed(1)}m height, ${Math.round(mmOf(p.fov))}mm)`,
    evaluate: (t, p, out) => {
      const sway = Math.sin(t * Math.PI * 2) * 0.3;
      setOut(out, sway, p.height, p.distance, 0, 1.25, 0, p.fov, 0, undefined, 4.0, 0, 0, 0, 0.12);
    },
  },
  {
    id: "eye-level",
    category: "angle",
    label: "Eye Level",
    badge: "0°",
    glyph: "eye-level",
    compareWith: "low-angle",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "aperture"],
    defaults: { height: 1.58, distance: 2.8, fov: 32, aperture: 2.8 },
    directorPrompt: (p) =>
      `Neutral eye-level 1.58m medium shot, ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => {
      const x = Math.sin(t * Math.PI * 2) * 0.18;
      setOut(out, x, 1.58, p.distance, 0, 1.52, 0, p.fov, 0, p.distance, p.aperture, 0, 0, 0, 0.08);
    },
  },
  {
    id: "low-angle",
    category: "angle",
    label: "Low Angle",
    badge: "-25°",
    glyph: "low-angle",
    compareWith: "high-angle",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["height", "distance", "fov"],
    defaults: { height: 0.55, distance: 2.7, fov: 42 },
    directorPrompt: (p) =>
      `Heroic low-angle -25° from ${p.height.toFixed(2)}m looking up, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const x = Math.sin(t * Math.PI * 2) * 0.25;
      setOut(out, x, p.height, p.distance, 0, 1.48, 0, p.fov, 0, undefined, 4.0, 0, 0, 0, 0.12);
    },
  },
  {
    id: "ground-level",
    category: "angle",
    label: "Ground Level",
    badge: "0.15m",
    glyph: "ground-level",
    compareWith: "low-angle",
    guides: ["horizon", "safe"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "focusDist"],
    defaults: { height: 0.15, distance: 3.2, fov: 46, focusDist: 3.2 },
    directorPrompt: (p) =>
      `Ground-level 0.15m floor-skimming wide ${Math.round(mmOf(p.fov))}mm, focus ${p.focusDist.toFixed(1)}m`,
    evaluate: (t, p, out) => {
      const z = p.distance - t * 0.5;
      setOut(out, 0.25, 0.15, z, 0, 1.05, 0, p.fov, 0, p.focusDist, 2.8, 0, 0, 0, 0.18);
    },
  },
  {
    id: "ots",
    category: "angle",
    label: "Over Shoulder",
    badge: "OTS",
    glyph: "ots",
    compareWith: "two-shot",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture", "focusDist"],
    defaults: { fov: 28, aperture: 2.0, focusDist: 2.3 },
    directorPrompt: (p) =>
      `Dirty over-the-shoulder past Leo onto Maya, ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => {
      const breath = Math.sin(t * Math.PI * 2) * 0.035;
      setOut(out, 1.72 + breath, 1.55, 1.54, 0.28, 1.5, 0.14, p.fov, 0, p.focusDist, p.aperture, 0, 0, 0, 0.06);
    },
  },
  {
    id: "pov",
    category: "angle",
    label: "First-Person",
    badge: "POV",
    glyph: "pov",
    compareWith: "ots",
    guides: ["center"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "shake", "intensity"],
    defaults: { fov: 48, shake: 0.8, intensity: 1 },
    directorPrompt: (p) =>
      `First-person POV from Maya's eyes (${Math.round(mmOf(p.fov))}mm), looking between watch and Leo`,
    evaluate: (t, p, out) => {
      const look = easeInOutFn(Math.sin(t * Math.PI));
      const tx = lerp(1.35, -0.85, look * 0.85 * clamp(p.intensity, 0.2, 1.2));
      const ty = lerp(1.62, 0.94, look * 0.85);
      const tz = lerp(0.9, 2.2, look * 0.85);
      const swayX = Math.sin(t * Math.PI * 4) * 0.015 * p.shake;
      const swayY = Math.cos(t * Math.PI * 6) * 0.012 * p.shake;
      const roll = Math.sin(t * Math.PI * 2) * 1.4 * p.shake;
      setOut(out, swayX, 1.58 + swayY, 0.05, tx, ty, tz, p.fov, roll, undefined, 2.8, 0, 0, 0, 0.25, 0, "stage", true, true);
    },
  },
  {
    id: "dutch",
    category: "angle",
    label: "Dutch Angle",
    badge: "18°",
    glyph: "dutch",
    compareWith: "eye-level",
    guides: ["horizon", "thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["roll", "fov", "distance"],
    defaults: { roll: 18, fov: 38, distance: 2.9 },
    directorPrompt: (p) =>
      `Dutch canted angle ${p.roll >= 0 ? "+" : ""}${Math.round(p.roll)}° roll, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const push = lerp(p.distance + 0.35, p.distance - 0.25, easeInOutFn(t));
      setOut(out, 0.35, 1.42, push, 0, 1.45, 0, p.fov, p.roll, push, 4.0, 0, 0, 0, 0.2);
    },
  },
  {
    id: "ews",
    category: "size",
    label: "Extreme Wide",
    badge: "EWS",
    glyph: "ews",
    compareWith: "ws",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "height", "aperture"],
    defaults: { fov: 46, height: 2.2, aperture: 11 },
    directorPrompt: (p) =>
      `Extreme wide establishing shot (EWS, 8% frame fill), ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => evalSizeShot(t, p, out, 0.12, 0.9, 1.72, 0.12),
  },
  {
    id: "ws",
    category: "size",
    label: "Wide Shot",
    badge: "WS",
    glyph: "ws",
    compareWith: "fs",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "height", "aperture"],
    defaults: { fov: 40, height: 1.55, aperture: 8 },
    directorPrompt: (p) =>
      `Wide shot (WS) framing full figure + colonnade depth, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => evalSizeShot(t, p, out, 0.2, 0.9, 1.72, 0.08),
  },
  {
    id: "fs",
    category: "size",
    label: "Full Body",
    badge: "FS",
    glyph: "fs",
    compareWith: "ms",
    guides: ["thirds", "safe"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "height", "aperture"],
    defaults: { fov: 34, height: 1.25, aperture: 5.6 },
    directorPrompt: (p) =>
      `Full shot (FS) head-to-toe Maya centered in studio, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => evalSizeShot(t, p, out, 0.72, 0.88, 1.72, 0.05),
  },
  {
    id: "ms",
    category: "size",
    label: "Medium Shot",
    badge: "MS",
    glyph: "ms",
    compareWith: "mcu",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture", "height"],
    defaults: { fov: 28, aperture: 2.8, height: 1.42 },
    directorPrompt: (p) =>
      `Waist-up medium shot (MS), ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => evalSizeShot(t, p, out, 0.78, 1.28, 0.85, 0.04),
  },
  {
    id: "mcu",
    category: "size",
    label: "Medium Close",
    badge: "MCU",
    glyph: "mcu",
    compareWith: "cu",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture"],
    defaults: { fov: 24, aperture: 2.0, height: 1.54 },
    directorPrompt: (p) =>
      `Chest-up medium close-up (MCU), ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => evalSizeShot(t, p, out, 0.78, 1.46, 0.56, 0.03),
  },
  {
    id: "cu",
    category: "size",
    label: "Close-Up",
    badge: "CU",
    glyph: "cu",
    compareWith: "mcu",
    guides: ["thirds", "center"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture"],
    defaults: { fov: 20, aperture: 1.6, height: 1.58 },
    directorPrompt: (p) =>
      `Head-and-shoulders close-up (CU) on Maya, ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => evalSizeShot(t, p, out, 0.8, 1.56, 0.34, 0.02),
  },
  {
    id: "ecu",
    category: "size",
    label: "Macro Insert",
    badge: "ECU",
    glyph: "ecu",
    compareWith: "cu",
    guides: ["center", "safe"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture", "focusDist"],
    defaults: { fov: 18, aperture: 1.4, focusDist: 0.78 },
    directorPrompt: (p) =>
      `Extreme close-up (ECU) macro insert on glowing brass watch dial, ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => {
      const [wx, wy, wz] = STAGE_ZONES.pedestal.watchCenter;
      const dist = distanceToFill(0.24, 0.75, p.fov);
      const orbit = (t - 0.5) * 0.25;
      setOut(out, wx + Math.sin(orbit) * dist, wy + 0.08, wz + Math.cos(orbit) * dist, wx, wy, wz, p.fov, 0, p.focusDist, p.aperture, 0, 0, 0, 0.1);
    },
  },
  {
    id: "two-shot",
    category: "size",
    label: "Two-Shot",
    badge: "2S",
    glyph: "two-shot",
    compareWith: "ots",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "aperture"],
    defaults: { distance: 3.4, fov: 30, aperture: 4.0 },
    directorPrompt: (p) =>
      `Balanced two-shot framing Maya and Leo at ${p.distance.toFixed(1)}m, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const drift = Math.sin(t * Math.PI * 2) * 0.16;
      setOut(out, 0.65 + drift, 1.52, 0.45 + p.distance, 0.68, 1.44, 0.45, p.fov, 0, p.distance, p.aperture, 0, 0, 0, 0.08);
    },
  },
  {
    id: "locked-off",
    category: "framing",
    label: "Locked-Off",
    badge: "Static",
    glyph: "locked-off",
    compareWith: "follow",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "distance", "aperture"],
    defaults: { fov: 34, distance: 4.2, aperture: 8 },
    directorPrompt: (p) =>
      `Locked-off tripod frame at ${p.distance.toFixed(1)}m while Maya crosses X (-3.2m to +3.2m)`,
    evaluate: (t, p, out) => {
      const ap = 1e-4 + 0.9999 * t;
      setOut(out, 0, 1.52, p.distance, 0, 1.32, 0, p.fov, 0, p.distance, p.aperture, 0, 0, 0, 0, ap);
    },
  },
  {
    id: "centered",
    category: "framing",
    label: "Symmetry",
    badge: "Center",
    glyph: "centered",
    compareWith: "rule-of-thirds",
    guides: ["center", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov"],
    defaults: { distance: 3.8, fov: 38 },
    directorPrompt: (p) =>
      `Dead-center symmetrical framing down colonnade axis, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const z = lerp(p.distance + 0.4, p.distance - 0.4, easeInOutFn(t));
      setOut(out, 0, 1.52, z, 0, 1.48, 0, p.fov, 0, z, 5.6, 0, 0, 0, 0.2);
    },
  },
  {
    id: "rule-of-thirds",
    category: "framing",
    label: "Lead Room",
    badge: "1/3",
    glyph: "rule-of-thirds",
    compareWith: "centered",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture", "distance"],
    defaults: { fov: 30, aperture: 2.8, distance: 3.1 },
    directorPrompt: (p) =>
      `Rule-of-thirds framing with open lead room ahead of Maya, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const ap = 1e-4 + 0.9999 * clamp01(0.38 + t * 0.24);
      const mx = mayaWorldX(ap);
      const leadOffset = 0.68;
      setOut(out, mx + leadOffset * 0.65, 1.54, p.distance, mx + leadOffset, 1.45, 0, p.fov, 0, p.distance, p.aperture, 0, 0, 0, 0.25, ap);
    },
  },
  {
    id: "tilt",
    category: "framing",
    label: "Tilt Sweep",
    badge: "Pitch",
    glyph: "tilt",
    compareWith: "pedestal",
    guides: ["horizon", "center"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "intensity"],
    defaults: { distance: 3.2, fov: 34, intensity: 1 },
    directorPrompt: (p) =>
      `Vertical tripod tilt reveal from boots (0.2m) up to eye line and colonnade (${Math.round(mmOf(p.fov))}mm, ${p.distance.toFixed(1)}m)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const ty = lerp(0.25, 1.58 + 0.8 * (p.intensity - 1), u);
      const vel = sampleDerivative(easeInOutFn, t);
      setOut(out, 0, 1.35, p.distance, 0, ty, 0, p.fov, 0, p.distance, 5.6, 0, vel * 0.08, 0, vel * 0.65);
    },
  },
  {
    id: "pan",
    category: "framing",
    label: "Pan Sweep",
    badge: "Yaw",
    glyph: "pan",
    compareWith: "truck",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "distance", "intensity"],
    defaults: { fov: 30, distance: 3.9, intensity: 1 },
    directorPrompt: (p) =>
      `Horizontal tripod pan sweeping from watch pedestal across Maya to Leo (${Math.round(mmOf(p.fov))}mm, ${p.intensity.toFixed(1)}x span)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const span = p.intensity;
      const tx = lerp(-1.1 * span, 1.45 * span, u);
      const tz = lerp(1.8, 0.85, u);
      const vel = sampleDerivative(easeInOutFn, t);
      setOut(out, 0.15, 1.52, p.distance, tx, 1.35, tz, p.fov, 0, p.distance, 4.0, vel * 0.12, 0, 0, vel * 0.7);
    },
  },
  {
    id: "lock-on",
    category: "framing",
    label: "Target Lock",
    badge: "Track",
    glyph: "lock-on",
    compareWith: "follow",
    guides: ["center", "thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "distance", "aperture"],
    defaults: { fov: 30, distance: 3.8, aperture: 2.8 },
    directorPrompt: (p) =>
      `Fixed-position tripod lock-on tracking walking Maya from -3.2m to +3.2m (${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)})`,
    evaluate: (t, p, out) => {
      const ap = 1e-4 + 0.9999 * t;
      const mx = mayaWorldX(ap);
      const dist = Math.hypot(mx, p.distance);
      setOut(out, 0, 1.56, p.distance, mx, 1.42, 0, p.fov, 0, dist, p.aperture, 0, 0, 0, 0.55, ap);
    },
  },
  {
    id: "horizon-lock",
    category: "framing",
    label: "Horizon Lock",
    badge: "0° Roll",
    glyph: "horizon-lock",
    compareWith: "roll-bank",
    guides: ["horizon", "thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "intensity"],
    defaults: { fov: 40, intensity: 1 },
    directorPrompt: (p) =>
      `Horizon-locked swoop maintaining exact 0° level roll while banking around Maya (${Math.round(mmOf(p.fov))}mm, ${p.intensity.toFixed(1)}x arc)`,
    evaluate: (t, p, out) => {
      const a = (t - 0.5) * 1.3 * p.intensity;
      const px = Math.sin(a) * 3.4;
      const pz = Math.cos(a) * 3.4;
      const py = 1.55 + Math.sin(t * Math.PI * 2) * 0.45 * p.intensity;
      setOut(out, px, py, pz, 0, 1.38, 0, p.fov, 0, 3.4, 5.6, 0, 0, 0, 0.5);
    },
  },
  {
    id: "roll-bank",
    category: "framing",
    label: "Bank Roll",
    badge: "±28°",
    glyph: "roll-bank",
    compareWith: "horizon-lock",
    guides: ["horizon", "center"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["roll", "fov", "intensity"],
    defaults: { roll: 28, fov: 40, intensity: 1 },
    directorPrompt: (p) =>
      `FPV banking roll swoop swinging ±${Math.round(Math.abs(p.roll))}° through the turn`,
    evaluate: (t, p, out) => {
      const a = (t - 0.5) * 1.3 * p.intensity;
      const px = Math.sin(a) * 3.4;
      const pz = Math.cos(a) * 3.4;
      const py = 1.55 + Math.sin(t * Math.PI * 2) * 0.45 * p.intensity;
      const rollDeg = Math.sin(t * Math.PI * 2) * p.roll;
      setOut(out, px, py, pz, 0, 1.38, 0, p.fov, rollDeg, 3.4, 5.6, 0, 0, 0, 0.65);
    },
  },
  {
    id: "dolly-in",
    category: "motion",
    label: "Dolly Push",
    badge: "Dolly",
    glyph: "dolly-in",
    compareWith: "optical-zoom",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "distance", "aperture"],
    defaults: { fov: 32, distance: 4.5, aperture: 2.8 },
    directorPrompt: (p) =>
      `Physical dolly push from ${p.distance.toFixed(1)}m into close 1.3m with true parallax, ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const z = lerp(p.distance, 1.3, u);
      const vel = sampleDerivative(easeInOutFn, t);
      setOut(out, 0, 1.52, z, 0, 1.5, 0, p.fov, 0, z, p.aperture, 0, 0, 0, vel * 0.7);
    },
  },
  {
    id: "truck",
    category: "motion",
    label: "Lateral Truck",
    badge: "Truck",
    glyph: "truck",
    compareWith: "pan",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "intensity"],
    defaults: { distance: 3.1, fov: 34, intensity: 1 },
    directorPrompt: (p) =>
      `Lateral camera truck parallel to Maya showing foreground/colonnade parallax (${Math.round(mmOf(p.fov))}mm, ${p.distance.toFixed(1)}m)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const x = lerp(-1.8 * p.intensity, 1.8 * p.intensity, u);
      const vel = sampleDerivative(easeInOutFn, t);
      setOut(out, x, 1.48, p.distance, x * 0.45, 1.4, 0, p.fov, 0, p.distance, 4.0, 0, 0, 0, vel * 0.65);
    },
  },
  {
    id: "pedestal",
    category: "motion",
    label: "Pedestal Lift",
    badge: "Ped",
    glyph: "pedestal",
    compareWith: "tilt",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "intensity"],
    defaults: { distance: 2.8, fov: 34, intensity: 1 },
    directorPrompt: (p) =>
      `Vertical column pedestal lift rising from 0.45m to ${(0.45 + 1.8 * p.intensity).toFixed(2)}m keeping sightline level (${Math.round(mmOf(p.fov))}mm)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const y = lerp(0.45, 0.45 + 1.8 * p.intensity, u);
      const vel = sampleDerivative(easeInOutFn, t);
      setOut(out, 0, y, p.distance, 0, y - 0.05, 0, p.fov, 0, p.distance, 4.0, 0, 0, 0, vel * 0.55);
    },
  },
  {
    id: "crane",
    category: "motion",
    label: "Crane Swoop",
    badge: "Jib",
    glyph: "crane",
    compareWith: "pedestal",
    guides: ["horizon", "safe"],
    durationSec: 5,
    showSpeedCurve: false,
    controls: ["fov", "height", "intensity"],
    defaults: { fov: 38, height: 4.8, intensity: 1 },
    directorPrompt: (p) =>
      `Jib crane rising from 1.2m intimate framing up to ${p.height.toFixed(1)}m stage reveal`,
    evaluate: (t, p, out) => {
      const u = settleOutFn(t);
      const y = lerp(1.25, p.height, u);
      const z = lerp(2.4, 5.4 * clamp(p.intensity, 0.6, 1.4), u);
      const x = Math.sin(u * Math.PI * 0.6) * 1.4;
      setOut(out, x, y, z, 0, lerp(1.45, 1.0, u), 0, p.fov, 0, Math.hypot(x, y - 1.2, z), 5.6, 0, 0, 0, sampleDerivative(settleOutFn, t) * 0.7);
    },
  },
  {
    id: "follow",
    category: "motion",
    label: "Follow Track",
    badge: "Steadi",
    glyph: "follow",
    compareWith: "locked-off",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "height"],
    defaults: { distance: 2.6, fov: 34, height: 1.52 },
    directorPrompt: (p) =>
      `Smooth Steadicam tracking shot following Maya at ${p.distance.toFixed(1)}m offset`,
    evaluate: (t, p, out) => {
      const ap = 1e-4 + 0.9999 * t;
      const mx = mayaWorldX(ap);
      setOut(out, mx - 1.1, p.height, p.distance, mx + 0.4, 1.42, 0, p.fov, 0, Math.hypot(1.5, p.distance), 2.8, 0, 0, 0, 0.55, ap);
    },
  },
  {
    id: "orbit",
    category: "motion",
    label: "Arc Orbit",
    badge: "360°",
    glyph: "orbit",
    compareWith: "crane",
    guides: ["center", "thirds"],
    durationSec: 5,
    showSpeedCurve: false,
    controls: ["distance", "height", "fov"],
    defaults: { distance: 2.9, height: 1.56, fov: 32 },
    directorPrompt: (p) =>
      `Full 360° hero arc orbit around Maya at ${p.distance.toFixed(1)}m radius`,
    evaluate: (t, p, out) => {
      const a = t * Math.PI * 2;
      const px = Math.sin(a) * p.distance;
      const pz = Math.cos(a) * p.distance;
      setOut(out, px, p.height, pz, 0, 1.44, 0, p.fov, 0, p.distance, 2.8, 0, 0, 0, 0.65);
    },
  },
  {
    id: "fly-through",
    category: "motion",
    label: "Portal Fly",
    badge: "FPV",
    glyph: "fly-through",
    compareWith: "dolly-in",
    guides: ["center", "safe"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "height", "intensity"],
    defaults: { fov: 46, height: 1.6, intensity: 1 },
    directorPrompt: (p) =>
      `Continuous glide flying straight through the foreground archway portal onto Maya (${Math.round(mmOf(p.fov))}mm, ${p.height.toFixed(1)}m)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const z = lerp(6.8, 1.65, u);
      const y = p.height + Math.sin(u * Math.PI) * 0.22 * p.intensity;
      setOut(out, 0, y, z, 0, 1.45, 0, p.fov, Math.sin(u * Math.PI) * 3.5 * p.intensity, z, 4.0, 0, 0, 0, sampleDerivative(easeInOutFn, t) * 0.85);
    },
  },
  {
    id: "one-take",
    category: "motion",
    label: "One-Take",
    badge: "Oner",
    glyph: "one-take",
    compareWith: "fly-through",
    guides: ["thirds", "safe"],
    durationSec: 7,
    showSpeedCurve: false,
    controls: ["fov", "aperture"],
    defaults: { fov: 38, aperture: 2.8 },
    directorPrompt: (p) =>
      `Continuous 7s one-take Catmull-Rom spline: outside arch -> portal -> watch -> orbit Maya & Leo -> crane reveal (${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)})`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const [px, py, pz] = evalCatmull(ONE_TAKE_POS, u);
      const [tx, ty, tz] = evalCatmull(ONE_TAKE_TGT, u);
      const dist = Math.hypot(px - tx, py - ty, pz - tz);
      setOut(out, px, py, pz, tx, ty, tz, p.fov, Math.sin(u * Math.PI * 2) * 2.5, dist, p.aperture, 0, 0, 0, 0.72);
    },
  },
  {
    id: "gimbal",
    category: "motion",
    label: "Gimbal Glide",
    badge: "3-Axis",
    glyph: "gimbal",
    compareWith: "handheld",
    guides: ["horizon", "thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["distance", "fov", "height"],
    defaults: { distance: 2.6, fov: 36, height: 1.52 },
    directorPrompt: (p) =>
      `Stabilized 3-axis gimbal glide beside walking Maya (0° horizon, ${Math.round(mmOf(p.fov))}mm at ${p.distance.toFixed(1)}m)`,
    evaluate: (t, p, out) => {
      const ap = 1e-4 + 0.9999 * t;
      const mx = mayaWorldX(ap);
      setOut(out, mx - 0.55, p.height, p.distance, mx + 0.35, 1.46, 0, p.fov, 0, p.distance, 2.8, 0, 0, 0, 0.55, ap);
    },
  },
  {
    id: "handheld",
    category: "motion",
    label: "Handheld Shake",
    badge: "Rig",
    glyph: "handheld",
    compareWith: "gimbal",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["shake", "fov", "distance"],
    defaults: { shake: 1.1, fov: 36, distance: 2.6 },
    directorPrompt: (p) =>
      `Organic shoulder-rig handheld walk beside Maya (${p.shake.toFixed(1)}x breath & step micro-shake)`,
    evaluate: (t, p, out) => {
      const ap = 1e-4 + 0.9999 * t;
      const mx = mayaWorldX(ap);
      const s = p.shake;
      const jx = (Math.sin(t * 23.1) * 0.035 + Math.sin(t * 53.7) * 0.015) * s;
      const jy = (Math.cos(t * 19.4) * 0.045 + Math.sin(t * 47.3) * 0.02) * s;
      const jRoll = (Math.sin(t * 17.8) * 1.9 + Math.cos(t * 39.2) * 0.9) * s;
      const tx = mx + 0.35 + Math.sin(t * 31.1) * 0.05 * s;
      const ty = 1.46 + Math.cos(t * 27.6) * 0.04 * s;
      setOut(out, mx - 0.55 + jx, 1.52 + jy, p.distance, tx, ty, 0, p.fov, jRoll, p.distance, 2.8, 0, 0, 0, 0.58, ap);
    },
  },
  {
    id: "linear",
    category: "speed",
    label: "Linear Pace",
    badge: "1.0×",
    glyph: "linear",
    compareWith: "ease-in-out",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: true,
    controls: ["fov", "distance"],
    defaults: { fov: 34, distance: 3.4 },
    directorPrompt: (p) =>
      `Constant linear velocity push-and-truck (no acceleration or deceleration), ${Math.round(mmOf(p.fov))}mm`,
    evaluate: (t, p, out) => {
      const x = lerp(-1.8, 1.8, t);
      const z = lerp(p.distance + 0.6, p.distance - 0.8, t);
      setOut(out, x, 1.52, z, x * 0.25, 1.44, 0, p.fov, 0, z, 4.0, 0, 0, 0, 0.5);
    },
  },
  {
    id: "slow-drift",
    category: "speed",
    label: "Slow Drift",
    badge: "0.3×",
    glyph: "slow-drift",
    compareWith: "linear",
    guides: ["thirds", "horizon"],
    durationSec: 6,
    showSpeedCurve: true,
    controls: ["fov", "aperture", "intensity"],
    defaults: { fov: 26, aperture: 2.0, intensity: 1 },
    directorPrompt: (p) =>
      `Meditative 0.3x creeping push-in drift, ${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => {
      const z = lerp(2.8, 2.8 - 0.55 * p.intensity, t);
      const x = lerp(-0.2, 0.2 * p.intensity, t);
      setOut(out, x, 1.54, z, 0, 1.48, 0, p.fov, 0, z, p.aperture, 0, 0, 0, 0.18);
    },
  },
  {
    id: "ease-in-out",
    category: "speed",
    label: "Smooth Ease",
    badge: "S-Curve",
    glyph: "ease-in-out",
    compareWith: "linear",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: true,
    controls: ["fov", "distance"],
    defaults: { fov: 34, distance: 3.4 },
    directorPrompt: (p) =>
      `Classic cubic S-curve ease-in-out camera move settling softly onto Maya (${Math.round(mmOf(p.fov))}mm, ${p.distance.toFixed(1)}m)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const x = lerp(-1.8, 1.8, u);
      const z = lerp(p.distance + 0.6, p.distance - 0.8, u);
      const vel = sampleDerivative(easeInOutFn, t);
      setOut(out, x, 1.52, z, x * 0.25, 1.44, 0, p.fov, 0, z, 4.0, 0, 0, 0, clamp01(vel * 0.6));
    },
  },
  {
    id: "speed-ramp",
    category: "speed",
    label: "Speed Ramp",
    badge: "4.5×",
    glyph: "speed-ramp",
    compareWith: "ease-in-out",
    guides: ["center", "safe"],
    durationSec: 4,
    showSpeedCurve: true,
    controls: ["speed", "fov"],
    defaults: { speed: 1.2, fov: 38 },
    directorPrompt: (p) =>
      `Dramatic 0.15x -> ${(3.8 * p.speed).toFixed(1)}x -> 0.15x speed ramp bursting past the archway into Maya CU (${Math.round(mmOf(p.fov))}mm)`,
    evaluate: (t, p, out) => {
      const { u, vel } = speedRampMap(t, p.speed);
      const z = lerp(6.2, 1.45, u);
      const x = Math.sin(u * Math.PI) * 0.45;
      const smear = vel > 1.3 ? clamp((vel - 1.3) * 0.12, 0, 0.22) : 0;
      setOut(out, x, 1.52, z, 0, 1.48, 0, p.fov, 0, z, 2.8, 0, smear, 0, clamp01(vel / 2.2));
    },
  },
  {
    id: "match-speed",
    category: "speed",
    label: "Match Speed",
    badge: "Sync",
    glyph: "match-speed",
    compareWith: "locked-off",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: true,
    controls: ["fov", "distance", "aperture"],
    defaults: { fov: 34, distance: 2.8, aperture: 2.8 },
    directorPrompt: (p) =>
      `Velocity-locked 1.6 m/s parallel track matching Maya's walk stride while colonnade streams past (${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)})`,
    evaluate: (t, p, out) => {
      const ap = 1e-4 + 0.9999 * t;
      const mx = mayaWorldX(ap);
      setOut(out, mx, 1.52, p.distance, mx, 1.46, 0, p.fov, 0, p.distance, p.aperture, 0.04, 0, 0, 0.65, ap);
    },
  },
  {
    id: "hard-cut",
    category: "speed",
    label: "Hard Cut",
    badge: "0f",
    glyph: "hard-cut",
    compareWith: "whip-pan",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: true,
    controls: ["fov", "aperture"],
    defaults: { fov: 30, aperture: 2.4 },
    directorPrompt: (p) =>
      `Zero-frame hard cut at midpoint from Maya MS to reverse OTS on Leo (${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)})`,
    evaluate: (t, p, out) => {
      const isSecond = t >= 0.5;
      const flash = isSecond && t < 0.54 ? 1 - (t - 0.5) / 0.04 : 0;
      const spike = Math.abs(t - 0.5) < 0.03 ? 1 : 0.05;
      if (!isSecond) {
        const drift = t * 0.2;
        setOut(out, 0.15, 1.48, 2.75 - drift, 0, 1.42, 0, p.fov, 0, 2.75, p.aperture, 0, 0, flash, spike);
      } else {
        const drift = (t - 0.5) * 0.2;
        setOut(out, -0.55, 1.54, -0.45 + drift, 1.35, 1.55, 0.9, p.fov * 0.88, 0, 2.35, p.aperture, 0, 0, flash, spike);
      }
    },
  },
  {
    id: "whip-pan",
    category: "speed",
    label: "Whip Pan",
    badge: "Smear",
    glyph: "whip-pan",
    compareWith: "hard-cut",
    guides: ["horizon"],
    durationSec: 3,
    showSpeedCurve: true,
    controls: ["fov", "intensity"],
    defaults: { fov: 34, intensity: 1 },
    directorPrompt: (p) =>
      `0.4s whip-pan snap across ${Math.round(110 * p.intensity)}° from Maya to Leo with directional velocity smear (${Math.round(mmOf(p.fov))}mm)`,
    evaluate: (t, p, out) => {
      const startT = 0.35;
      const endT = 0.62;
      let u = 0;
      let vel = 0;
      if (t <= startT) {
        u = 0;
        vel = 0;
      } else if (t >= endT) {
        u = 1;
        vel = 0;
      } else {
        const local = (t - startT) / (endT - startT);
        u = whipEaseFn(local);
        vel = sampleDerivative(whipEaseFn, local);
      }
      const angle = lerp(0, 1.92 * clamp(p.intensity, 0.5, 1.4), u);
      const tx = Math.sin(angle) * 2.2;
      const tz = 2.6 - Math.cos(angle) * 2.6;
      const blurX = clamp(vel * 0.28 * p.intensity, 0, 1);
      const roll = Math.sin(clamp01(vel * 0.5) * Math.PI) * 4.5;
      setOut(out, -0.25, 1.54, 2.6, tx, 1.52, tz, p.fov, roll, 2.6, 4.0, blurX, 0, 0, clamp01(vel * 0.45));
    },
  },
  {
    id: "match-cut",
    category: "speed",
    label: "Match Cut",
    badge: "Ring",
    glyph: "match-cut",
    compareWith: "hard-cut",
    guides: ["center", "safe"],
    durationSec: 4.5,
    showSpeedCurve: true,
    controls: ["fov", "aperture"],
    defaults: { fov: 28, aperture: 2.0 },
    directorPrompt: (p) =>
      `Graphic match cut: push into brass watch dial -> 0f cut to matching overhead spotlight ring pull-back (${Math.round(mmOf(p.fov))}mm f/${p.aperture.toFixed(1)})`,
    evaluate: (t, p, out) => {
      const [wx, wy, wz] = STAGE_ZONES.pedestal.watchCenter;
      const [rx, ry, rz] = STAGE_ZONES.matchRing.center;
      const isSecond = t >= 0.5;
      const flash = isSecond && t < 0.54 ? 1 - (t - 0.5) / 0.04 : 0;
      if (!isSecond) {
        const u = easeInOutFn(t * 2);
        const dist = lerp(1.9, 0.55, u);
        setOut(out, wx, wy, wz + dist, wx, wy, wz, p.fov, 0, dist, p.aperture, 0, 0, flash, clamp01(sampleDerivative(easeInOutFn, t * 2) * 0.6), 0, "stage");
      } else {
        const u = easeInOutFn((t - 0.5) * 2);
        const dist = lerp(3.25, 5.8, u);
        setOut(out, rx, ry - dist, rz + 0.05, rx, ry, rz, p.fov, 0, dist, p.aperture, 0, 0, flash, clamp01(sampleDerivative(easeInOutFn, (t - 0.5) * 2) * 0.6), 0, "match-ring");
      }
    },
  },
  {
    id: "wide-fov",
    category: "lens",
    label: "Wide 20mm",
    badge: "84°",
    glyph: "wide-fov",
    compareWith: "telephoto-fov",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "height"],
    defaults: { fov: Math.round(fovOf(20) * 10) / 10, height: 1.48 },
    directorPrompt: (p) =>
      `Wide ${Math.round(mmOf(p.fov))}mm lens (${p.fov.toFixed(1)}° V-FOV) distance-compensated to match Maya's scale`,
    evaluate: (t, p, out) => {
      const dist = distanceToFill(1.1, 0.65, p.fov);
      const sway = Math.sin(t * Math.PI * 2) * 0.14;
      setOut(out, sway, p.height, dist, 0, 1.38, 0, p.fov, 0, dist, 5.6, 0, 0, 0, 0.1);
    },
  },
  {
    id: "normal-fov",
    category: "lens",
    label: "Normal 45mm",
    badge: "44°",
    glyph: "normal-fov",
    compareWith: "wide-fov",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture"],
    defaults: { fov: Math.round(fovOf(45) * 10) / 10, aperture: 2.8 },
    directorPrompt: (p) =>
      `Natural ${Math.round(mmOf(p.fov))}mm standard lens (${p.fov.toFixed(1)}° V-FOV) f/${p.aperture.toFixed(1)}`,
    evaluate: (t, p, out) => {
      const dist = distanceToFill(1.1, 0.65, p.fov);
      const sway = Math.sin(t * Math.PI * 2) * 0.12;
      setOut(out, sway, 1.48, dist, 0, 1.38, 0, p.fov, 0, dist, p.aperture, 0, 0, 0, 0.08);
    },
  },
  {
    id: "telephoto-fov",
    category: "lens",
    label: "Tele 105mm",
    badge: "19°",
    glyph: "telephoto-fov",
    compareWith: "wide-fov",
    guides: ["thirds", "center"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture"],
    defaults: { fov: Math.round(fovOf(105) * 10) / 10, aperture: 2.0 },
    directorPrompt: (p) =>
      `Compressed ${Math.round(mmOf(p.fov))}mm telephoto (${p.fov.toFixed(1)}° V-FOV) flattening colonnade layers behind Maya`,
    evaluate: (t, p, out) => {
      const dist = distanceToFill(1.1, 0.65, p.fov);
      const sway = Math.sin(t * Math.PI * 2) * 0.1;
      setOut(out, sway, 1.48, dist, 0, 1.38, 0, p.fov, 0, dist, p.aperture, 0, 0, 0, 0.08);
    },
  },
  {
    id: "optical-zoom",
    category: "lens",
    label: "Optical Zoom",
    badge: "28→90",
    glyph: "optical-zoom",
    compareWith: "dolly-in",
    guides: ["center", "thirds"],
    durationSec: 4,
    showSpeedCurve: true,
    controls: ["distance", "intensity"],
    defaults: { distance: 4.5, intensity: 1 },
    directorPrompt: (p) =>
      `Locked-tripod optical zoom at ${p.distance.toFixed(1)}m (${Math.round(28)}mm->${Math.round(28 + 62 * p.intensity)}mm, zero parallax shift)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const fovStart = fovOf(28);
      const fovEnd = fovOf(28 + 62 * clamp(p.intensity, 0.3, 1.8));
      const fov = lerp(fovStart, fovEnd, u);
      setOut(out, 0, 1.52, p.distance, 0, 1.48, 0, fov, 0, p.distance, 2.8, 0, 0, 0, sampleDerivative(easeInOutFn, t) * 0.65);
    },
  },
  {
    id: "dolly-zoom",
    category: "lens",
    label: "Dolly Zoom",
    badge: "Vertigo",
    glyph: "dolly-zoom",
    compareWith: "dolly-in",
    guides: ["center", "thirds"],
    durationSec: 4,
    showSpeedCurve: true,
    controls: ["distance", "fov", "intensity"],
    defaults: { distance: 3.2, fov: 36, intensity: 1 },
    directorPrompt: (p) =>
      `Vertigo dolly-zoom counter-tracking at ${p.distance.toFixed(1)}m base keeping Maya's screen height locked while colonnade warps`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const span = 18 * clamp(p.intensity, 0.25, 1.5);
      const fovStart = clamp(p.fov + span, 18, 86);
      const fovEnd = clamp(p.fov - span * 0.85, 10, fovStart - 6);
      const fov = lerp(fovStart, fovEnd, u);
      const dist = dollyZoom(p.distance, fovStart, fov);
      setOut(out, 0, 1.5, dist, 0, 1.46, 0, fov, 0, dist, 4.0, 0, 0, 0, sampleDerivative(easeInOutFn, t) * 0.75);
    },
  },
  {
    id: "shallow-dof",
    category: "lens",
    label: "Shallow DOF",
    badge: "f/1.4",
    glyph: "shallow-dof",
    compareWith: "deep-focus",
    guides: ["thirds"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["aperture", "focusDist", "fov"],
    defaults: { aperture: 1.4, focusDist: 2.55, fov: 22 },
    directorPrompt: (p) =>
      `Razor-thin f/${p.aperture.toFixed(1)} shallow depth of field at ${p.focusDist.toFixed(2)}m, creamy practical bokeh`,
    evaluate: (t, p, out) => {
      const x = Math.sin(t * Math.PI * 2) * 0.14;
      setOut(out, -0.15 + x, 1.52, 2.55, 0, 1.48, 0, p.fov, 0, p.focusDist, p.aperture, 0, 0, 0, 0.08);
    },
  },
  {
    id: "deep-focus",
    category: "lens",
    label: "Deep Focus",
    badge: "f/16",
    glyph: "deep-focus",
    compareWith: "shallow-dof",
    guides: ["thirds", "horizon"],
    durationSec: 4,
    showSpeedCurve: false,
    controls: ["fov", "aperture"],
    defaults: { fov: 46, aperture: 16 },
    directorPrompt: (p) =>
      `Deep-focus f/${p.aperture.toFixed(0)} staging keeping foreground watch, Maya, Leo, and colonnade sharp`,
    evaluate: (t, p, out) => {
      const x = Math.sin(t * Math.PI * 2) * 0.16;
      setOut(out, -0.35 + x, 1.32, 3.6, 0.15, 1.32, 0.4, p.fov, 0, 3.6, p.aperture, 0, 0, 0, 0.08);
    },
  },
  {
    id: "rack-focus",
    category: "lens",
    label: "Rack Focus",
    badge: "Pull",
    glyph: "rack-focus",
    compareWith: "shallow-dof",
    guides: ["center", "thirds"],
    durationSec: 5,
    showSpeedCurve: true,
    controls: ["aperture", "fov", "focusDist"],
    defaults: { aperture: 1.4, fov: 26, focusDist: 1.58 },
    directorPrompt: (p) =>
      `3-plane rack focus pull at f/${p.aperture.toFixed(1)}: brass watch (1.6m) -> Maya (4.0m) -> bokeh pillar (10.2m)`,
    evaluate: (t, p, out) => {
      const u = easeInOutFn(t);
      const near = Math.max(1.0, p.focusDist);
      const mid = 3.96;
      const far = 10.2;
      const focusDist =
        u < 0.5 ? lerp(near, mid, easeInOutFn(u * 2)) : lerp(mid, far, easeInOutFn((u - 0.5) * 2));
      setOut(out, -1.2, 0.94, 3.75, -0.3, 1.24, 0.4, p.fov, 0, focusDist, p.aperture, 0, 0, 0, sampleDerivative(easeInOutFn, t) * 0.5);
    },
  },
];

export const PRESET_BY_ID: Record<PresetId, ShotPreset> = Object.fromEntries(
  PRESETS.map((preset) => [preset.id, preset]),
) as Record<PresetId, ShotPreset>;

export const PRESETS_BY_CATEGORY: Record<CategoryId, readonly ShotPreset[]> = {
  angle: PRESETS.filter((p) => p.category === "angle"),
  size: PRESETS.filter((p) => p.category === "size"),
  framing: PRESETS.filter((p) => p.category === "framing"),
  motion: PRESETS.filter((p) => p.category === "motion"),
  speed: PRESETS.filter((p) => p.category === "speed"),
  lens: PRESETS.filter((p) => p.category === "lens"),
};

export const resolveParams = (
  preset: ShotPreset,
  overrides?: Partial<Record<ParamKey, number>>,
): ResolvedParams => {
  const out = { ...BASE_DEFAULTS, ...preset.defaults };
  if (overrides) {
    for (const key of Object.keys(overrides) as ParamKey[]) {
      const raw = overrides[key];
      if (typeof raw === "number" && Number.isFinite(raw)) {
        const def = PARAM_DEFS[key];
        out[key] = clamp(raw, def.min, def.max);
      }
    }
  }
  return out;
};

export const createEmptyCameraSample = (): CameraSample => ({
  pos: [0, 1.58, 3.6],
  target: [0, 1.5, 0],
  fov: 32,
  rollDeg: 0,
  focusDist: 3.6,
  fstop: 5.6,
  motionBlur: [0, 0],
  cutFlash: 0,
  speedNorm: 0,
  actorProgress: 0,
  sceneMode: "stage",
  hideHeroHead: false,
  showPovHands: false,
});

export const sampleVelocityCurve = (
  preset: ShotPreset,
  params: ResolvedParams,
  samples = 48,
): VelocitySample[] => {
  const count = Math.max(2, Math.floor(samples));
  const scratch = createEmptyCameraSample();
  const list: VelocitySample[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    preset.evaluate(t, params, scratch);
    list.push({
      t,
      speedNorm: scratch.speedNorm,
      fov: scratch.fov,
      focusDist: scratch.focusDist,
    });
  }
  return list;
};

export const serializePresetsManifest = () => ({
  version: 1,
  count: PRESETS.length,
  categories: CATEGORIES,
  params: PARAM_DEFS,
  stageZones: STAGE_ZONES,
  presets: PRESETS.map((p) => ({
    id: p.id,
    category: p.category,
    label: p.label,
    badge: p.badge ?? null,
    glyph: p.glyph,
    compareWith: p.compareWith ?? null,
    guides: p.guides,
    durationSec: p.durationSec,
    showSpeedCurve: p.showSpeedCurve,
    controls: p.controls,
    defaults: p.defaults,
    directorPrompt: p.directorPrompt(resolveParams(p)),
  })),
});
