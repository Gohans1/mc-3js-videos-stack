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
const BALLISTIC_DT = 1 / 240;
const BALLISTIC_MAX_STEPS = 7200;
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

export function sampleImpactShake(spec: ImpactShakeSpec, t: number): ImpactShakeSample {
  const s = t - spec.start;
  if (!Number.isFinite(s) || s <= 0) {
    return { offsetY: 0, rockRad: 0, toppleRad: 0 };
  }
  const freq = spec.freq ?? 45;
  const decay = spec.decay ?? 7;
  const hopHeight = spec.hopHeight ?? 0;
  const hopDuration = spec.hopDuration ?? 0.25;
  const rockAngle = spec.rockAngle ?? 0;
  const toppleAngle = spec.toppleAngle ?? 0;
  const toppleDuration = spec.toppleDuration ?? 0.28;

  const offsetY =
    hopHeight > 0 && hopDuration > 0 && s < hopDuration
      ? hopHeight * Math.sin((Math.PI * s) / hopDuration)
      : 0;

  const rockRad =
    rockAngle !== 0 ? rockAngle * Math.exp(-s * decay) * Math.sin(s * freq) : 0;

  let toppleRad = 0;
  if (toppleAngle !== 0) {
    const u = toppleDuration > 0 ? Math.min(1, s / toppleDuration) : 1;
    toppleRad = toppleAngle * u * u;
  }

  return { offsetY, rockRad, toppleRad };
}

export function sampleBallisticArc(opts: BallisticArcOptions, t: number): BallisticArcSample {
  const groundY = opts.groundY ?? 0;
  const elapsed = t - opts.start;
  if (!Number.isFinite(elapsed) || elapsed <= 0) {
    return {
      position: [opts.origin[0], opts.origin[1], opts.origin[2]],
      spinRad: 0,
      grounded: opts.origin[1] <= groundY + 1e-4,
      bounces: 0,
    };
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

  const totalSteps = Math.min(BALLISTIC_MAX_STEPS, Math.floor(elapsed / BALLISTIC_DT));
  const rem = elapsed <= BALLISTIC_MAX_STEPS * BALLISTIC_DT ? elapsed - totalSteps * BALLISTIC_DT : 0;

  const advance = (h: number) => {
    if (h <= 0) return;
    if (grounded) {
      const slide = Math.exp(-(drag + friction * 6) * h);
      x += vx * h;
      z += vz * h;
      vx *= slide;
      vz *= slide;
      spinRad += spinRate * h;
      spinRate *= slide;
      return;
    }

    if (drag === 0) {
      x += vx * h;
      z += vz * h;
      const nextY = y + vy * h - 0.5 * gravity * h * h;
      const nextVy = vy - gravity * h;
      y = nextY;
      vy = nextVy;
    } else {
      const damp = Math.exp(-drag * h);
      x += vx * h;
      z += vz * h;
      vx *= damp;
      vz *= damp;
      vy = vy * damp - gravity * h;
      y += vy * h;
    }

    spinRad += spinRate * h;
    if (drag > 0) spinRate *= Math.exp(-drag * 0.5 * h);

    if (y <= groundY && vy < 0) {
      y = groundY;
      bounces += 1;
      const reboundedVy = -vy * restitution;
      const slideKeep = 1 - friction;
      vx *= slideKeep;
      vz *= slideKeep;
      spinRate *= 1 - friction * 0.6;
      if (reboundedVy < BALLISTIC_SETTLE_VY) {
        vy = 0;
        grounded = true;
      } else {
        vy = reboundedVy;
        grounded = false;
      }
    }
  };

  for (let i = 0; i < totalSteps; i++) {
    advance(BALLISTIC_DT);
    if (grounded && Math.hypot(vx, vz) < 1e-5 && Math.abs(spinRate) < 1e-4) break;
  }
  if (rem > 1e-9 && !(grounded && Math.hypot(vx, vz) < 1e-5 && Math.abs(spinRate) < 1e-4)) {
    advance(rem);
  }

  return {
    position: [x, y, z],
    spinRad,
    grounded,
    bounces,
  };
}
