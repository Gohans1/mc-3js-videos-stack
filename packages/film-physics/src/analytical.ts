import { mulberry32, mulberryAt } from "./materials.ts";

export interface DoorFallOptions {
  height: number;
  startAngleRad?: number;
  endAngleRad?: number;
  initialAngularVel?: number;
  restitution?: number;
  gravity?: number;
  hz?: number;
  maxSeconds?: number;
}

export interface BakedDoorFall {
  angleAt: (elapsed: number) => number;
  slamTime: number;
  duration: number;
  bounces: number[];
}

export interface ImpactShakeSpec {
  start: number;
  freq?: number;
  decay?: number;
  hopHeight?: number;
  hopDuration?: number;
  rockAxis?: [number, number, number];
  rockAngle?: number;
  toppleAxis?: [number, number, number];
  toppleAngle?: number;
  toppleDuration?: number;
}

export interface ImpactShakeSample {
  offsetY: number;
  rockRad: number;
  toppleRad: number;
}

export interface BallisticArcOptions {
  start: number;
  origin: [number, number, number];
  velocity: [number, number, number];
  drag?: number;
  gravity?: number;
  groundY?: number;
  restitution?: number;
  friction?: number;
  spinAxis?: [number, number, number];
  spinSpeed?: number;
}

export interface BallisticArcSample {
  position: [number, number, number];
  spinRad: number;
  grounded: boolean;
  bounces: number;
}

const DEFAULT_DOOR_END_RAD = Math.PI / 2 - 0.035;
const SETTLE_OMEGA = 0.5;
const BALLISTIC_MAX_BOUNCES = 64;
const BALLISTIC_SETTLE_VY = 0.08;

export function bakeDoorFall(opts: DoorFallOptions): BakedDoorFall {
  const { height } = opts;
  if (!Number.isFinite(height) || height <= 0) {
    throw new Error(`bakeDoorFall: height must be a positive finite number, got ${height}`);
  }
  const startAngle = opts.startAngleRad ?? 0;
  const endAngle = opts.endAngleRad ?? DEFAULT_DOOR_END_RAD;
  if (!Number.isFinite(startAngle) || !Number.isFinite(endAngle) || endAngle <= startAngle) {
    throw new Error(`bakeDoorFall: endAngleRad (${endAngle}) must be greater than startAngleRad (${startAngle})`);
  }
  const hz = opts.hz ?? 1000;
  if (!Number.isFinite(hz) || hz <= 0) {
    throw new Error(`bakeDoorFall: hz must be positive, got ${hz}`);
  }
  const maxSeconds = opts.maxSeconds ?? 2.5;
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) {
    throw new Error(`bakeDoorFall: maxSeconds must be positive, got ${maxSeconds}`);
  }
  const restitution = Math.max(0, Math.min(0.95, opts.restitution ?? 0.2));
  const gravity = opts.gravity ?? 9.8;
  const dt = 1 / hz;
  const steps = Math.max(2, Math.ceil(maxSeconds * hz) + 1);
  const k = (3 * gravity) / (2 * height);
  const samples = new Float64Array(steps);
  const bounces: number[] = [];

  let angle = startAngle;
  let omega = opts.initialAngularVel ?? 2.5;
  let slamTime: number | null = null;

  for (let i = 0; i < steps; i++) {
    samples[i] = angle;
    omega += k * Math.sin(angle) * dt;
    angle += omega * dt;
    if (angle >= endAngle) {
      angle = endAngle;
      if (omega > 0) {
        const hitTime = (i + 1) * dt;
        bounces.push(hitTime);
        if (slamTime === null) slamTime = hitTime;
        omega = omega * restitution < SETTLE_OMEGA ? 0 : -restitution * omega;
      } else {
        omega = 0;
      }
    }
  }

  const duration = (steps - 1) * dt;
  const resolvedSlam = slamTime ?? duration;

  const angleAt = (elapsed: number): number => {
    if (!Number.isFinite(elapsed) || elapsed <= 0) return startAngle;
    if (elapsed >= duration) return samples[steps - 1]!;
    const f = elapsed * hz;
    const i = Math.min(steps - 2, Math.max(0, Math.floor(f)));
    const u = f - i;
    return samples[i]! * (1 - u) + samples[i + 1]! * u;
  };

  return { angleAt, slamTime: resolvedSlam, duration, bounces };
}

/** The samplers write into `out` when they get one, and allocate nothing then. */
export function sampleImpactShake(
  spec: ImpactShakeSpec,
  t: number,
  out: ImpactShakeSample = { offsetY: 0, rockRad: 0, toppleRad: 0 },
): ImpactShakeSample {
  const s = t - spec.start;
  if (!Number.isFinite(s) || s <= 0) {
    out.offsetY = 0;
    out.rockRad = 0;
    out.toppleRad = 0;
    return out;
  }
  const freq = spec.freq ?? 45;
  const decay = spec.decay ?? 7;
  const hopHeight = spec.hopHeight ?? 0;
  const hopDuration = spec.hopDuration ?? 0.25;
  const rockAngle = spec.rockAngle ?? 0;
  const toppleAngle = spec.toppleAngle ?? 0;
  const toppleDuration = spec.toppleDuration ?? 0.28;

  out.offsetY =
    hopHeight > 0 && hopDuration > 0 && s < hopDuration
      ? hopHeight * Math.sin((Math.PI * s) / hopDuration)
      : 0;

  out.rockRad =
    rockAngle !== 0 ? rockAngle * Math.exp(-s * decay) * Math.sin(s * freq) : 0;

  out.toppleRad = 0;
  if (toppleAngle !== 0) {
    const u = toppleDuration > 0 ? Math.min(1, s / toppleDuration) : 1;
    out.toppleRad = toppleAngle * u * u;
  }

  return out;
}

function flightHeight(y0: number, vy0: number, g: number, drag: number, dt: number): number {
  if (drag <= 0) return y0 + vy0 * dt - 0.5 * g * dt * dt;
  const vt = g / drag;
  return y0 + ((vy0 + vt) / drag) * (1 - Math.exp(-drag * dt)) - vt * dt;
}

function solveFlightImpactDt(
  y0: number,
  vy0: number,
  g: number,
  drag: number,
  groundY: number,
  maxDt: number,
): number | null {
  if (g <= 0) {
    if (vy0 >= 0) return null;
    if (drag <= 0) {
      const dt = (y0 - groundY) / -vy0;
      return dt <= maxDt ? dt : null;
    }
    const maxDrop = -vy0 / drag;
    if (maxDrop <= y0 - groundY) return null;
    const dt = -Math.log(1 - ((y0 - groundY) * drag) / -vy0) / drag;
    return dt <= maxDt ? dt : null;
  }
  if (drag <= 0) {
    const disc = vy0 * vy0 + 2 * g * Math.max(0, y0 - groundY);
    const dt = (vy0 + Math.sqrt(disc)) / g;
    return dt > 0 && dt <= maxDt ? dt : null;
  }
  const vt = g / drag;
  const tPeak = vy0 > 0 ? Math.log(1 + vy0 / vt) / drag : 0;
  if (maxDt <= tPeak) return null;
  if (flightHeight(y0, vy0, g, drag, maxDt) > groundY) return null;
  let lo = tPeak;
  let hi = maxDt;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (flightHeight(y0, vy0, g, drag, mid) > groundY) lo = mid;
    else hi = mid;
  }
  return hi;
}

export function sampleBallisticArc(
  opts: BallisticArcOptions,
  t: number,
  out: BallisticArcSample = { position: [0, 0, 0], spinRad: 0, grounded: false, bounces: 0 },
): BallisticArcSample {
  const groundY = opts.groundY ?? 0;
  const elapsed = t - opts.start;
  if (!Number.isFinite(elapsed) || elapsed <= 0) {
    out.position[0] = opts.origin[0];
    out.position[1] = opts.origin[1];
    out.position[2] = opts.origin[2];
    out.spinRad = 0;
    out.grounded = opts.origin[1] <= groundY + 1e-4;
    out.bounces = 0;
    return out;
  }

  const drag = Math.max(0, opts.drag ?? 0.35);
  const gravity = opts.gravity ?? 9.81;
  const restitution = Math.max(0, Math.min(0.95, opts.restitution ?? 0.35));
  const friction = Math.max(0, Math.min(1, opts.friction ?? 0.7));
  let spinRate = opts.spinSpeed ?? 0;

  let x = opts.origin[0];
  let y = Math.max(groundY, opts.origin[1]);
  let z = opts.origin[2];
  let vx = opts.velocity[0];
  let vy = opts.velocity[1];
  let vz = opts.velocity[2];
  let spinRad = 0;
  let bounces = 0;
  let grounded = y <= groundY + 1e-4 && vy <= 0;
  let rem = elapsed;

  for (let b = 0; b < BALLISTIC_MAX_BOUNCES && rem > 1e-9 && !grounded; b++) {
    const dtHit = solveFlightImpactDt(y, vy, gravity, drag, groundY, rem);
    const dt = dtHit ?? rem;
    if (dt > 0 && drag <= 0) {
      x += vx * dt;
      z += vz * dt;
      y += vy * dt - 0.5 * gravity * dt * dt;
      vy -= gravity * dt;
      spinRad += spinRate * dt;
    } else if (dt > 0) {
      const e = Math.exp(-drag * dt);
      const invK = (1 - e) / drag;
      const vt = gravity / drag;
      x += vx * invK;
      z += vz * invK;
      vx *= e;
      vz *= e;
      y += (vy + vt) * invK - vt * dt;
      vy = (vy + vt) * e - vt;
      const spinDrag = drag * 0.5;
      const es = Math.exp(-spinDrag * dt);
      spinRad += spinRate * ((1 - es) / spinDrag);
      spinRate *= es;
    }
    if (dtHit === null) {
      rem = 0;
      break;
    }
    y = groundY;
    rem -= dtHit;
    bounces += 1;
    vx *= 1 - friction;
    vz *= 1 - friction;
    spinRate *= 1 - friction * 0.6;
    vy = -vy * restitution;
    grounded = vy < BALLISTIC_SETTLE_VY;
  }
  if (rem > 1e-9) {
    if (!grounded) y = groundY;
    grounded = true;
    const drain = drag + friction * 6;
    const e = Math.exp(-drain * rem);
    const slide = drain > 0 ? (1 - e) / drain : rem;
    x += vx * slide;
    z += vz * slide;
    spinRad += spinRate * slide;
  }

  out.position[0] = x;
  out.position[1] = y;
  out.position[2] = z;
  out.spinRad = spinRad;
  out.grounded = grounded;
  out.bounces = bounces;
  return out;
}

export interface PaperFlutterOptions {
  start?: number;
  delay?: number;
  duration?: number;
  origin: readonly [number, number, number];
  dir: readonly [number, number];
  distance?: number;
  floorY?: number;
  floorClearance?: number;
  loftHeight?: number;
  spinRad?: number;
  flutterAmp?: number;
  flutterFreq?: number;
  phase?: number;
}

export interface PaperFlutterSample {
  position: [number, number, number];
  rotationOffset: [number, number, number];
  progress: number;
  settled: boolean;
}

export interface PaperBurstOptions {
  count?: number;
  seed?: number;
  start?: number;
  origin: readonly [number, number, number];
  direction?: readonly [number, number];
  spreadRad?: number;
  distanceRange?: readonly [number, number];
  delayRange?: readonly [number, number];
  durationRange?: readonly [number, number];
  loftRange?: readonly [number, number];
  floorY?: number;
  floorClearance?: number;
  clearanceStep?: number;
  spinRad?: number;
  flutterAmp?: number;
  flutterFreq?: number;
  items?: readonly Partial<PaperFlutterOptions>[];
}

export interface BakedPaperBurst {
  specs: readonly PaperFlutterOptions[];
  duration: number;
  sampleAt: (index: number, t: number, out?: PaperFlutterSample) => PaperFlutterSample;
  sampleAll: (t: number, out?: PaperFlutterSample[]) => PaperFlutterSample[];
}

export interface SurfaceJoltOptions {
  index?: number;
  seed?: number;
  duration?: number;
  hopHeight?: number;
  rattleAmp?: number;
  yawAmp?: number;
  rockAmp?: number;
  freq?: number;
  decay?: number;
}

export interface SurfaceJoltSample {
  offset: [number, number, number];
  yawRad: number;
  rockRad: number;
  rollRad: number;
  active: boolean;
}

/** The length of a direction on the floor, or 0 when it points nowhere: then it counts as +Z. */
function headingLength(dir: readonly [number, number]): number {
  const len = Math.hypot(dir[0], dir[1]);
  return Number.isFinite(len) && len > 1e-6 ? len : 0;
}

function allocPaperSample(out?: PaperFlutterSample): PaperFlutterSample {
  return (
    out ?? {
      position: [0, 0, 0],
      rotationOffset: [0, 0, 0],
      progress: 0,
      settled: false,
    }
  );
}

export function samplePaperFlutter(
  opts: PaperFlutterOptions,
  t: number,
  out?: PaperFlutterSample,
): PaperFlutterSample {
  const duration = opts.duration ?? 1.15;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`samplePaperFlutter: duration must be a positive finite number, got ${duration}`);
  }
  const target = allocPaperSample(out);
  const start = opts.start ?? 0;
  const delay = opts.delay ?? 0;
  const elapsed = t - start - delay;
  const ox = opts.origin[0];
  const oy = opts.origin[1];
  const oz = opts.origin[2];

  if (!Number.isFinite(elapsed) || elapsed <= 0) {
    target.position[0] = ox;
    target.position[1] = oy;
    target.position[2] = oz;
    target.rotationOffset[0] = 0;
    target.rotationOffset[1] = 0;
    target.rotationOffset[2] = 0;
    target.progress = 0;
    target.settled = false;
    return target;
  }

  const heading = headingLength(opts.dir);
  const ux = heading ? opts.dir[0] / heading : 0;
  const uz = heading ? opts.dir[1] / heading : 1;
  const distance = opts.distance ?? 0.75;
  const floorY = opts.floorY ?? 0;
  const floorClearance = opts.floorClearance ?? 0.002;
  const loftHeight = opts.loftHeight ?? 0.32;
  const spinRad = opts.spinRad ?? 2.2;
  const flutterAmp = opts.flutterAmp ?? 0.5;
  const flutterFreq = opts.flutterFreq ?? 18;
  const phase = opts.phase ?? 0;
  const spinDir = Math.abs(ux) > 1e-6 ? Math.sign(ux) : 1;

  const u = Math.min(1, elapsed / duration);
  const settled = u >= 1;
  const outDist = settled ? distance : distance * (1 - (1 - u) * (1 - u));
  const landY = floorY + floorClearance;
  const y = settled
    ? landY
    : oy + (landY - oy) * (u * u) + loftHeight * Math.sin(Math.PI * u) * (1 - 0.5 * u);

  target.position[0] = ox + ux * outDist;
  target.position[1] = y;
  target.position[2] = oz + uz * outDist;
  target.rotationOffset[0] = settled ? 0 : flutterAmp * Math.sin(u * flutterFreq + phase) * (1 - u);
  target.rotationOffset[1] = 0;
  target.rotationOffset[2] = spinDir * spinRad * u;
  target.progress = u;
  target.settled = settled;
  return target;
}

export function bakePaperBurst(opts: PaperBurstOptions): BakedPaperBurst {
  const count = opts.count ?? opts.items?.length ?? 6;
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`bakePaperBurst: count must be a non-negative integer, got ${count}`);
  }
  const rng = mulberry32((opts.seed ?? 1) >>> 0);
  const mean = opts.direction ?? [0.35, 1];
  const heading = headingLength(mean);
  const meanAngle = heading ? Math.atan2(mean[1] / heading, mean[0] / heading) : Math.PI / 2;
  const spreadRad = opts.spreadRad ?? 0.75;
  const [distMin, distMax] = opts.distanceRange ?? [0.45, 0.95];
  const [delayMin, delayMax] = opts.delayRange ?? [0.02, 0.16];
  const [durMin, durMax] = opts.durationRange ?? [1.0, 1.35];
  if (!Number.isFinite(durMin) || !Number.isFinite(durMax) || durMin <= 0 || durMax < durMin) {
    throw new Error(`bakePaperBurst: durationRange must be positive finite numbers, got [${durMin}, ${durMax}]`);
  }
  const [loftMin, loftMax] = opts.loftRange ?? [0.24, 0.4];
  const baseClearance = opts.floorClearance ?? 0.002;
  const clearanceStep = opts.clearanceStep ?? 0.0008;

  const baseStart = opts.start ?? 0;
  const lerpRange = (lo: number, hi: number, t: number) => lo + (hi - lo) * t;
  const specs: PaperFlutterOptions[] = [];
  let maxDuration = 0;

  for (let i = 0; i < count; i++) {
    const over = opts.items?.[i];
    const angle = meanAngle + (rng() - 0.5) * spreadRad;
    const itemStart = over?.start ?? baseStart;
    const delay = over?.delay ?? lerpRange(delayMin, delayMax, rng());
    const duration = over?.duration ?? lerpRange(durMin, durMax, rng());
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`bakePaperBurst: item ${i} duration must be positive finite, got ${duration}`);
    }
    if (!Number.isFinite(itemStart) || !Number.isFinite(delay)) {
      throw new Error(`bakePaperBurst: item ${i} start/delay must be finite`);
    }
    const spec: PaperFlutterOptions = {
      start: itemStart,
      delay,
      duration,
      origin: over?.origin ?? opts.origin,
      dir: over?.dir ?? [Math.cos(angle), Math.sin(angle)],
      distance: over?.distance ?? lerpRange(distMin, distMax, rng()),
      floorY: over?.floorY ?? opts.floorY ?? 0,
      floorClearance: over?.floorClearance ?? baseClearance + i * clearanceStep,
      loftHeight: over?.loftHeight ?? lerpRange(loftMin, loftMax, rng()),
      spinRad: over?.spinRad ?? (opts.spinRad ?? 2.2) * (0.75 + 0.5 * rng()),
      flutterAmp: over?.flutterAmp ?? opts.flutterAmp ?? 0.5,
      flutterFreq: over?.flutterFreq ?? (opts.flutterFreq ?? 18) * (0.85 + 0.3 * rng()),
      phase: over?.phase ?? rng() * Math.PI * 2,
    };
    specs.push(spec);
    maxDuration = Math.max(maxDuration, Math.max(0, itemStart - baseStart + delay + duration));
  }

  const sampleAt = (index: number, t: number, out?: PaperFlutterSample): PaperFlutterSample => {
    const spec = specs[index];
    if (!spec) {
      throw new RangeError(`bakePaperBurst.sampleAt: index ${index} out of range (0..${specs.length - 1})`);
    }
    return samplePaperFlutter(spec, t, out);
  };

  const sampleAll = (t: number, out?: PaperFlutterSample[]): PaperFlutterSample[] => {
    const list = out ?? [];
    list.length = specs.length;
    for (let i = 0; i < specs.length; i++) {
      list[i] = samplePaperFlutter(specs[i]!, t, list[i]);
    }
    return list;
  };

  return { specs, duration: maxDuration, sampleAt, sampleAll };
}

export function sampleSurfaceJolt(
  opts: SurfaceJoltOptions,
  elapsed: number,
  out?: SurfaceJoltSample,
): SurfaceJoltSample {
  const target: SurfaceJoltSample =
    out ?? {
      offset: [0, 0, 0],
      yawRad: 0,
      rockRad: 0,
      rollRad: 0,
      active: false,
    };

  const duration = opts.duration ?? 1.2;
  if (!Number.isFinite(elapsed) || elapsed <= 0 || !Number.isFinite(duration) || duration <= 0 || elapsed >= duration) {
    target.offset[0] = 0;
    target.offset[1] = 0;
    target.offset[2] = 0;
    target.yawRad = 0;
    target.rockRad = 0;
    target.rollRad = 0;
    target.active = false;
    return target;
  }

  const index = Math.trunc(opts.index ?? 0);
  const seed = Math.trunc(opts.seed ?? 1) >>> 0;
  const own = (seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;

  const k = 0.6 + 0.8 * mulberryAt(own, 1);
  const phase = mulberryAt(own, 2) * Math.PI * 2;
  const sign = mulberryAt(own, 3) < 0.5 ? -1 : 1;
  const az = mulberryAt(own, 4) * Math.PI * 2;

  const hopHeight = opts.hopHeight ?? 0.045;
  const rattleAmp = opts.rattleAmp ?? 0.014;
  const yawAmp = opts.yawAmp ?? 0.08;
  const rockAmp = opts.rockAmp ?? 0.06;
  const freq = opts.freq ?? 30;
  const decay = opts.decay ?? 5;

  const u = elapsed / duration;
  let tail = 1;
  if (u > 0.75) {
    const f = (u - 0.75) / 0.25;
    tail = Math.max(0, 1 - f * f * (3 - 2 * f));
  }
  const attack = 1 - Math.exp(-elapsed * 45);
  const env = Math.exp(-elapsed * decay * k) * tail;

  const rattle = rattleAmp * k * env * Math.sin(elapsed * freq * 1.1 + phase) * attack;
  target.offset[0] = rattle * Math.cos(az);
  target.offset[1] = hopHeight * k * env * Math.abs(Math.sin(elapsed * freq * k));
  target.offset[2] = rattle * Math.sin(az);
  target.yawRad = yawAmp * k * sign * env * Math.sin(elapsed * freq * 0.65 + phase * 0.5) * attack;
  target.rockRad = rockAmp * k * env * Math.sin(elapsed * freq * 0.9 + phase) * attack;
  target.rollRad = rockAmp * 0.7 * k * env * Math.cos(elapsed * freq * 0.85 + phase) * attack;
  target.active = true;
  return target;
}
