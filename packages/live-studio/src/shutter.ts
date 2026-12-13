export const SHUTTER_TIMINGS = ["open", "center", "close"] as const;
export type ShutterTiming = (typeof SHUTTER_TIMINGS)[number];
export interface Shutter {
  angle?: number;
  timing?: ShutterTiming;
  phase?: number;
  samples?: number;
  apertureSamples?: number;
}
export interface ApertureSample {
  x: number;
  y: number;
}
const LEFT = { open: 0, center: 0.5, close: 1 } as const;
const EPS = 1e-7;

export function shutterTimes(
  t: number,
  fps: number,
  samples: number,
  from: number,
  to: number,
  shutter?: Shutter,
) {
  const span = Math.min(360, Math.max(0, shutter?.angle ?? 180)) / 360 / fps;
  if (samples <= 1 || span <= 0) return [t];
  const phase = Math.min(1, Math.max(-1, shutter?.phase ?? 0)) / fps;
  const start = t - span * LEFT[shutter?.timing ?? "open"] + phase;
  const end = start + span;
  const a = Math.max(from, start);
  const b = Math.min(to - EPS, end);
  if (!(b > a)) return [t];
  return Array.from({ length: samples }, (_, i) => a + ((b - a) * (i + 0.5)) / samples);
}

type PictureSpan = {
  from: number;
  sourceFrom: number;
  sourceTo: number;
  frame?: number;
  blank?: boolean;
};

const isPictureBreak = (before: PictureSpan, after: PictureSpan) =>
  !!before.blank !== !!after.blank ||
  !(Math.abs((before.frame ?? before.sourceTo) - (after.frame ?? after.sourceFrom)) < 1e-5);

export function shutterBounds(
  t: number,
  start: number,
  end: number,
  spans: readonly PictureSpan[],
  cuts: readonly number[] = [],
) {
  let from = start,
    to = end;
  for (const cut of cuts) {
    if (cut <= t) from = Math.max(from, cut);
    else if (cut > t) to = Math.min(to, cut);
  }
  for (let i = 1; i < spans.length; i++) {
    if (!isPictureBreak(spans[i - 1], spans[i])) continue;
    const cut = spans[i].from;
    if (cut <= t) from = Math.max(from, cut);
    else to = Math.min(to, cut);
  }
  return [from, to] as const;
}

export function compileShutterBounds(spans: readonly PictureSpan[], cuts: readonly number[]) {
  const boundaries = cuts.filter((cut) => !Number.isNaN(cut));
  for (let i = 1; i < spans.length; i++) {
    if (isPictureBreak(spans[i - 1], spans[i])) boundaries.push(spans[i].from);
  }
  boundaries.sort((a, b) => a - b || Number(Object.is(a, 0)) - Number(Object.is(b, 0)));
  return (t: number, start: number, end: number) => {
    let low = 0;
    let high = boundaries.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (boundaries[mid] <= t) low = mid + 1;
      else high = mid;
    }
    return [
      Math.max(start, boundaries[low - 1] ?? -Infinity),
      Math.min(end, boundaries[low] ?? Infinity),
    ] as const;
  };
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
export const apertureSamples = (count: number, time = 0): (ApertureSample | undefined)[] => {
  if (count <= 1) return [undefined];
  const pairs = Math.floor(count / 2);
  const turn = time * GOLDEN_ANGLE;
  const result: ApertureSample[] = count % 2 === 0 ? [] : [{ x: 0, y: 0 }];
  for (let i = 0; i < pairs; i++) {
    const radius = Math.sqrt((i + 0.5) / pairs);
    const angle = i * GOLDEN_ANGLE + turn;
    const x = Math.cos(angle) * radius,
      y = Math.sin(angle) * radius;
    result.push({ x, y }, { x: -x, y: -y });
  }
  return result;
};

const MOTION_GAP_RATIO = 0.004;
const MIN_MOTION_GAP_PX = 3;
export const MAX_SHUTTER_SAMPLES = 64;
export interface CameraPose {
  facing: readonly number[];
  pos?: readonly number[];
  focusDist?: number;
}
export const shutterSamples = (base: number, shutter?: Shutter) => {
  if (base <= 1) return base;
  const raw = shutter?.samples;
  const target = typeof raw === "number" && Number.isFinite(raw) ? Math.round(raw) : base;
  return Math.min(MAX_SHUTTER_SAMPLES, Math.max(base, target));
};
export const samplesForMotion = (
  samples: number,
  before: CameraPose,
  after: CameraPose,
  fovDeg: number,
  height: number,
) => {
  const fovRad = (fovDeg * Math.PI) / 180;
  if (!(fovRad > 0) || !(height > 0)) return samples;
  const gapPx = Math.max(MIN_MOTION_GAP_PX, height * MOTION_GAP_RATIO);
  const f0Len = Math.hypot(before.facing[0], before.facing[1], before.facing[2]);
  const f1Len = Math.hypot(after.facing[0], after.facing[1], after.facing[2]);
  if (!(f0Len > 0) || !(f1Len > 0)) return samples;
  const dot =
    before.facing[0] * after.facing[0] +
    before.facing[1] * after.facing[1] +
    before.facing[2] * after.facing[2];
  const turn = Math.acos(Math.min(1, Math.max(-1, dot / (f0Len * f1Len))));
  const pxTurn = (turn / fovRad) * height;
  let pxLat = 0;
  let pxAxial = 0;
  if (before.pos && after.pos) {
    const dx = after.pos[0] - before.pos[0];
    const dy = after.pos[1] - before.pos[1];
    const dz = after.pos[2] - before.pos[2];
    const fx = before.facing[0] / f0Len;
    const fy = before.facing[1] / f0Len;
    const fz = before.facing[2] / f0Len;
    const proj = dx * fx + dy * fy + dz * fz;
    const axial = Math.abs(proj);
    const lateral = Math.hypot(dx - proj * fx, dy - proj * fy, dz - proj * fz);
    const rawDist = before.focusDist ?? after.focusDist ?? 1.5;
    const dist = Number.isFinite(rawDist) && rawDist > 0 ? Math.max(0.25, rawDist) : 1.5;
    const worldH = 2 * dist * Math.tan(fovRad / 2);
    if (worldH > 0) pxLat = (lateral / worldH) * height;
    pxAxial = (axial / dist) * 0.25 * height;
  }
  const px = Math.hypot(pxTurn, pxLat) + pxAxial;
  if (!(px > gapPx)) return samples;
  return Math.min(MAX_SHUTTER_SAMPLES, Math.ceil((samples * px) / gapPx));
};

export interface SubPixelJitter {
  x: number;
  y: number;
}

export interface ViewOffsetCamera {
  setViewOffset(
    fullWidth: number,
    fullHeight: number,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void;
  clearViewOffset(): void;
}

export interface CinemaApertureOptions {
  time?: number;
  blades?: number;
  rotationRad?: number;
  anamorphicRatio?: number;
  catsEye?: number;
  catsEyeDirection?: number;
}

export function halton(index: number, base: number): number {
  if (!Number.isFinite(index) || !Number.isFinite(base) || index <= 0 || base < 2) return 0;
  const b = Math.floor(base);
  let i = Math.floor(index);
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= b;
    r += f * (i % b);
    i = Math.floor(i / b);
  }
  return r;
}

export function subPixelJitter(sampleIndex: number, totalSamples: number): SubPixelJitter {
  if (!Number.isFinite(totalSamples) || totalSamples <= 1) return { x: 0, y: 0 };
  const idx = Math.max(0, Math.floor(Number.isFinite(sampleIndex) ? sampleIndex : 0)) + 1;
  return {
    x: halton(idx, 5) - 0.5,
    y: halton(idx, 7) - 0.5,
  };
}

export function applyCameraSubPixelOffset(
  camera: ViewOffsetCamera,
  width: number,
  height: number,
  sampleIndex: number,
  totalSamples: number,
): SubPixelJitter {
  if (
    !Number.isFinite(totalSamples) ||
    totalSamples <= 1 ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    camera.clearViewOffset();
    return { x: 0, y: 0 };
  }
  const jitter = subPixelJitter(sampleIndex, totalSamples);
  camera.setViewOffset(width, height, jitter.x, jitter.y, width, height);
  return jitter;
}

export function clearCameraSubPixelOffset(camera: ViewOffsetCamera): void {
  camera.clearViewOffset();
}

function pcgShift(seed: number): number {
  let state = (Math.imul(seed | 0, 747796405) + 2891336453) >>> 0;
  const shift = ((state >>> 28) + 4) >>> 0;
  let word = Math.imul((state >>> shift) ^ state, 277803737) >>> 0;
  word = ((word >>> 22) ^ word) >>> 0;
  return word / 4294967296;
}

function concentricDisk(u1: number, u2: number): [number, number] {
  const sx = 2 * u1 - 1;
  const sy = 2 * u2 - 1;
  if (sx === 0 && sy === 0) return [0, 0];
  let r: number;
  let theta: number;
  if (Math.abs(sx) > Math.abs(sy)) {
    r = sx;
    theta = (Math.PI / 4) * (sy / sx);
  } else {
    r = sy;
    theta = Math.PI / 2 - (Math.PI / 4) * (sx / sy);
  }
  return r < 0 ? [-r, theta + Math.PI] : [r, theta];
}

export function cinemaApertureSamples(
  count: number,
  opts: CinemaApertureOptions = {},
): (ApertureSample | undefined)[] {
  if (!Number.isFinite(count) || count <= 1) return [undefined];
  const n = Math.floor(count);
  const time = Number.isFinite(opts.time) ? opts.time! : 0;
  const blades =
    opts.blades !== undefined && Number.isFinite(opts.blades) && opts.blades >= 3
      ? Math.floor(opts.blades)
      : 0;
  const rotation = Number.isFinite(opts.rotationRad) ? opts.rotationRad! : 0;
  const anamorphic =
    opts.anamorphicRatio !== undefined &&
    Number.isFinite(opts.anamorphicRatio) &&
    opts.anamorphicRatio > 0
      ? opts.anamorphicRatio
      : 1;
  const catsEye =
    opts.catsEye !== undefined && Number.isFinite(opts.catsEye)
      ? Math.min(0.85, Math.max(0, opts.catsEye))
      : 0;
  const catsDir = Number.isFinite(opts.catsEyeDirection) ? opts.catsEyeDirection! : 0;

  const timeSeed = Math.round(time * 10000);
  const shiftU = time === 0 ? 0 : pcgShift(timeSeed * 2 + 1);
  const shiftV = time === 0 ? 0 : pcgShift(timeSeed * 2 + 2);
  const sector = blades >= 3 ? (2 * Math.PI) / blades : 0;
  const halfSector = sector * 0.5;
  const cosHalf = blades >= 3 ? Math.cos(halfSector) : 1;
  const cosCat = Math.cos(catsDir);
  const sinCat = Math.sin(catsDir);

  const result: ApertureSample[] = [];
  for (let i = 0; i < n; i++) {
    const u1 = (halton(i + 1, 2) + shiftU) % 1;
    const u2 = (halton(i + 1, 3) + shiftV) % 1;
    let [r, theta] = concentricDisk(u1, u2);
    if (blades >= 3 && r > 0) {
      const rel = (((theta - rotation) % sector) + sector) % sector;
      const local = rel - halfSector;
      const polyScale = cosHalf / Math.max(Math.cos(local), 1e-4);
      r = Math.min(1, r * polyScale);
    }
    let x = Math.cos(theta) * r;
    let y = Math.sin(theta) * r;
    if (catsEye > 0) {
      const along = x * cosCat + y * sinCat;
      const perp = -x * sinCat + y * cosCat;
      const halfWidth = Math.max(0.12, 1 - catsEye * 0.65);
      const clippedAlong = along * halfWidth;
      const maxPerp = Math.sqrt(Math.max(0, 1 - clippedAlong * clippedAlong));
      const clampedPerp = Math.max(-maxPerp, Math.min(maxPerp, perp));
      x = clippedAlong * cosCat - clampedPerp * sinCat;
      y = clippedAlong * sinCat + clampedPerp * cosCat;
    }
    if (anamorphic !== 1) {
      x /= anamorphic;
    }
    result.push({ x, y });
  }
  return result;
}
