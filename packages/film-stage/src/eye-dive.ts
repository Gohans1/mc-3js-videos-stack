import type { ShotTransition } from "./transitions-meta";

export interface EyeDiveAnchorPoint {
  target: string;
  offset: [number, number, number];
}

export interface EyeDiveCameraKey {
  t: number;
  p: [number, number, number] | EyeDiveAnchorPoint;
  l: [number, number, number] | EyeDiveAnchorPoint;
  fov: number;
  wave: number;
  ease?: string;
  cut?: boolean;
}

export interface EyeDiveCarryOutOptions {
  duration: number;
  fromPos: readonly [number, number, number];
  toPos?: readonly [number, number, number];
  fromLook: readonly [number, number, number];
  toLook?: readonly [number, number, number];
  startFov?: number;
  endFov?: number;
  frameSpot?: readonly [number, number];
  fades?: number;
  sampleOffsets?: readonly number[];
}

export interface EyeDiveTrackOptions {
  pupilAnchor?: string;
  startPos: readonly [number, number, number];
  pupilAt: readonly [number, number, number];
  lookTarget: readonly [number, number, number];
  startTime?: number;
  duration?: number;
  pupilWidth?: number;
  nearDistance?: number;
  startFov?: number;
  startFrameSpot?: readonly [number, number];
  wholeFraction?: number;
  slopes?: readonly [number, number];
  steps?: number;
  aspect?: number;
  carryOut?: EyeDiveCarryOutOptions;
}

export interface EyeDiveTrackResult {
  diveKeys: EyeDiveCameraKey[];
  carryOutKeys: EyeDiveCameraKey[];
  transition: ShotTransition & {
    params: {
      uSpot: [number, number];
      uSize: [number, number];
      uSlopes: [number, number];
    };
  };
  rush: number;
  fades: number;
  first: [number, number];
  small: number;
  whole: number;
  slopes: [number, number];
  far: number;
  near: number;
}

export interface AnimalEyeDiveTrackOptions {
  eyeAnchor?: string;
  eyeAt: readonly [number, number, number];
  pupilOffset: readonly [number, number, number];
  intoDir: readonly [number, number, number];
  startPos: readonly [number, number, number];
  wideTarget: readonly [number, number, number];
  startTime?: number;
  duration: number;
  startFov?: number;
  endFov?: number;
  nearDistance?: number;
  power?: number;
  steps?: number;
  aspect?: number;
}

export interface AnimalEyeDiveTrackResult {
  keys: EyeDiveCameraKey[];
  far: number;
  near: number;
}

const roundN = (v: number, digits: number) => {
  const s = 10 ** digits;
  return Math.round(v * s) / s;
};
const round3 = (v: number) => roundN(v, 3);
const smoothRange = (x: number, a: number, b: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function seenInPicture(
  p: readonly [number, number, number],
  yaw: number,
  pitch: number,
  fov: number,
  spot: readonly [number, number, number],
  aspect = 9 / 16,
): [number, number] {
  const dx = spot[0] - p[0];
  const dy = spot[1] - p[1];
  const dz = spot[2] - p[2];
  const right = dx * Math.cos(yaw) + dz * Math.sin(yaw);
  let ahead = dx * Math.sin(yaw) - dz * Math.cos(yaw);
  const up = dy * Math.cos(pitch) - ahead * Math.sin(pitch);
  ahead = ahead * Math.cos(pitch) + dy * Math.sin(pitch);
  const k = Math.tan((fov * Math.PI) / 360);
  return [0.5 + right / ahead / (k * aspect) / 2, 0.5 - up / ahead / k / 2];
}

export function frameSpot(
  p: readonly [number, number, number],
  spot: readonly [number, number, number],
  sx: number,
  sy: number,
  fov: number,
  aspect = 9 / 16,
): [number, number, number] {
  const dx = spot[0] - p[0];
  const dy = spot[1] - p[1];
  const dz = spot[2] - p[2];
  let yaw = Math.atan2(dx, -dz);
  let pitch = Math.atan2(dy, Math.hypot(dx, dz));
  const k = Math.tan((fov * Math.PI) / 360);
  for (let i = 0; i < 40; i++) {
    const [x, y] = seenInPicture(p, yaw, pitch, fov, spot, aspect);
    yaw += (x - sx) * 2 * k * aspect * 0.7;
    pitch -= (y - sy) * 2 * k * 0.7;
    pitch = Math.max(-1.5, Math.min(1.5, pitch));
  }
  const c = Math.cos(pitch);
  return [
    round3(p[0] + 5 * Math.sin(yaw) * c),
    round3(p[1] + 5 * Math.sin(pitch)),
    round3(p[2] - 5 * Math.cos(yaw) * c),
  ];
}

export function buildEyeDiveTrack(opts: EyeDiveTrackOptions): EyeDiveTrackResult {
  const pupilAnchor = opts.pupilAnchor ?? "Keeper's pupil";
  const startTime = opts.startTime ?? 0;
  const duration = opts.duration ?? 1.1;
  const pupilWidth = opts.pupilWidth ?? 0.0021;
  const near = opts.nearDistance ?? 0.16;
  const startFov = opts.startFov ?? 32;
  const startFrameSpot = opts.startFrameSpot ?? [0.5, 0.38];
  const whole = opts.wholeFraction ?? 0.6;
  const slopes: [number, number] = [opts.slopes?.[0] ?? 0.03, opts.slopes?.[1] ?? 0.6];
  const steps = Math.max(1, Math.round(opts.steps ?? 18));
  const aspect = opts.aspect ?? 9 / 16;

  const off: [number, number, number] = [
    opts.startPos[0] - opts.pupilAt[0],
    opts.startPos[1] - opts.pupilAt[1],
    opts.startPos[2] - opts.pupilAt[2],
  ];
  const far = Math.hypot(off[0], off[1], off[2]);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`buildEyeDiveTrack: duration must be positive and finite (got ${duration})`);
  }
  if (!Number.isFinite(near) || near <= 0) {
    throw new Error(`buildEyeDiveTrack: nearDistance must be positive and finite (got ${near})`);
  }
  if (!Number.isFinite(pupilWidth) || pupilWidth <= 0) {
    throw new Error(`buildEyeDiveTrack: pupilWidth must be positive and finite (got ${pupilWidth})`);
  }
  if (!Number.isFinite(startFov) || startFov <= 0 || startFov >= 180) {
    throw new Error(`buildEyeDiveTrack: startFov must be in (0, 180) (got ${startFov})`);
  }
  if (!Number.isFinite(whole) || whole <= 0) {
    throw new Error(`buildEyeDiveTrack: wholeFraction must be positive and finite (got ${whole})`);
  }
  if (!Number.isFinite(aspect) || aspect <= 0) {
    throw new Error(`buildEyeDiveTrack: aspect must be positive and finite (got ${aspect})`);
  }
  if (
    opts.carryOut?.fades !== undefined &&
    (!Number.isFinite(opts.carryOut.fades) || opts.carryOut.fades <= 0)
  ) {
    throw new Error(
      `buildEyeDiveTrack: carryOut.fades must be positive and finite (got ${opts.carryOut.fades})`,
    );
  }
  if (!Number.isFinite(far) || far <= 1e-6) {
    throw new Error(`buildEyeDiveTrack: startPos must be distinct from pupilAt (got far=${far})`);
  }
  const aim = frameSpot(
    opts.startPos,
    opts.lookTarget,
    startFrameSpot[0],
    startFrameSpot[1],
    startFov,
    aspect,
  );
  const ahead = [
    aim[0] - opts.startPos[0],
    aim[1] - opts.startPos[1],
    aim[2] - opts.startPos[2],
  ] as const;
  const first = seenInPicture(
    opts.startPos,
    Math.atan2(ahead[0], -ahead[2]),
    Math.atan2(ahead[1], Math.hypot(ahead[0], ahead[2])),
    startFov,
    opts.pupilAt,
    aspect,
  );
  const small = pupilWidth / (2 * far * Math.tan((startFov * Math.PI) / 360));

  const diveKeys: EyeDiveCameraKey[] = [];
  for (let n = 0; n <= steps; n++) {
    const u = n / steps;
    const dive =
      3 * u ** 2 -
      2 * u ** 3 +
      slopes[0] * (u ** 3 - 2 * u ** 2 + u) +
      slopes[1] * (u ** 3 - u ** 2);
    const away = far * (near / far) ** dive;
    const fov =
      ((2 * Math.atan(pupilWidth / (2 * away * small * (whole / small) ** dive))) * 180) / Math.PI;
    const k = Math.min(1, u / 0.7);
    const ks = k * k * (3 - 2 * k);
    const sx = first[0] + (0.5 - first[0]) * ks;
    const sy = first[1] + (0.5 - first[1]) * ks;
    const scale = away / far;
    const pOffset: [number, number, number] = [
      round3(off[0] * scale),
      round3(off[1] * scale),
      round3(off[2] * scale),
    ];
    diveKeys.push({
      t: round3(startTime + u * duration),
      p: { target: pupilAnchor, offset: pOffset },
      l: { target: pupilAnchor, offset: frameSpot(pOffset, [0, 0, 0], sx, sy, fov, aspect) },
      fov: round3(fov),
      wave: 0,
      ease: "linear",
    });
  }

  const rush = (slopes[1] * Math.log(whole / small)) / duration;
  const fades = opts.carryOut?.fades ?? 0.14;
  const carryOutKeys: EyeDiveCameraKey[] = [];

  if (opts.carryOut) {
    const co = opts.carryOut;
    const coDur = co.duration;
    const toPos = co.toPos ?? co.fromPos;
    const toLook = co.toLook ?? co.fromLook;
    const startHalfFov = (co.startFov ?? 42) / 2;
    const endHalfFov = (co.endFov ?? 40) / 2;
    const [fx, fy] = co.frameSpot ?? [0.5, 0.38];
    const offsets = co.sampleOffsets ?? [0, 0.05, 0.1, 0.16, 0.23, 0.32, 0.45, 0.65, 1.1, 1.7];
    const samples = [...offsets.filter((a) => a < coDur - 0.01), coDur];
    const cutTime = startTime + duration;
    for (const after of samples) {
      const push = coDur > 0 ? after / coDur : 1;
      const p: [number, number, number] = [
        round3(lerp(co.fromPos[0], toPos[0], push)),
        round3(lerp(co.fromPos[1], toPos[1], push)),
        round3(lerp(co.fromPos[2], toPos[2], push)),
      ];
      const spot: [number, number, number] = [
        lerp(co.fromLook[0], toLook[0], push),
        lerp(co.fromLook[1], toLook[1], push),
        lerp(co.fromLook[2], toLook[2], push),
      ];
      const halfDeg = lerp(startHalfFov, endHalfFov, push);
      const wide =
        Math.tan((halfDeg * Math.PI) / 180) * Math.exp(rush * fades * Math.exp(-after / fades));
      const fov = ((2 * Math.atan(wide)) * 180) / Math.PI;
      carryOutKeys.push({
        t: round3(cutTime + after),
        p,
        l: frameSpot(p, spot, fx, fy, fov, aspect),
        fov: round3(fov),
        wave: 0,
        ease: "linear",
        ...(after === 0 ? { cut: true } : {}),
      });
    }
  }

  return {
    diveKeys,
    carryOutKeys,
    transition: {
      fx: "throughTheEye",
      len: round3(2 * duration),
      params: {
        uSpot: [roundN(first[0], 4), roundN(1 - first[1], 4)],
        uSize: [roundN(small, 5), whole],
        uSlopes: [slopes[0], slopes[1]],
      },
    },
    rush,
    fades,
    first,
    small,
    whole,
    slopes,
    far,
    near,
  };
}

export function buildAnimalEyeDiveTrack(
  opts: AnimalEyeDiveTrackOptions,
): AnimalEyeDiveTrackResult {
  const eyeAnchor = opts.eyeAnchor ?? "Rival's eye";
  const startTime = opts.startTime ?? 0;
  const startFov = opts.startFov ?? 51;
  const endFov = opts.endFov ?? 2;
  const near = opts.nearDistance ?? 0.145;
  const power = opts.power ?? 1.6;
  const steps = Math.max(1, Math.round(opts.steps ?? 40));
  const aspect = opts.aspect ?? 9 / 16;

  const rawOut: [number, number, number] = [
    opts.startPos[0] - opts.eyeAt[0] - opts.pupilOffset[0],
    opts.startPos[1] - opts.eyeAt[1] - opts.pupilOffset[1],
    opts.startPos[2] - opts.eyeAt[2] - opts.pupilOffset[2],
  ];
  const far = Math.hypot(rawOut[0], rawOut[1], rawOut[2]);
  if (!Number.isFinite(opts.duration) || opts.duration <= 0) {
    throw new Error(`buildAnimalEyeDiveTrack: duration must be positive and finite (got ${opts.duration})`);
  }
  if (!Number.isFinite(near) || near <= 0) {
    throw new Error(`buildAnimalEyeDiveTrack: nearDistance must be positive and finite (got ${near})`);
  }
  if (!Number.isFinite(startFov) || startFov <= 0 || startFov >= 180) {
    throw new Error(`buildAnimalEyeDiveTrack: startFov must be in (0, 180) (got ${startFov})`);
  }
  if (!Number.isFinite(endFov) || endFov <= 0 || endFov >= 180) {
    throw new Error(`buildAnimalEyeDiveTrack: endFov must be in (0, 180) (got ${endFov})`);
  }
  if (!Number.isFinite(aspect) || aspect <= 0) {
    throw new Error(`buildAnimalEyeDiveTrack: aspect must be positive and finite (got ${aspect})`);
  }
  if (!Number.isFinite(far) || far <= 1e-6) {
    throw new Error(
      `buildAnimalEyeDiveTrack: startPos must be distinct from eyeAt + pupilOffset (got far=${far})`,
    );
  }
  const out: [number, number, number] = [rawOut[0] / far, rawOut[1] / far, rawOut[2] / far];

  const keys: EyeDiveCameraKey[] = [];
  for (let n = 0; n <= steps; n++) {
    const x = n / steps;
    const closing = x ** power;
    const turned = smoothRange(x, 0, 0.6);
    const way = [
      out[0] + (opts.intoDir[0] - out[0]) * turned,
      out[1] + (opts.intoDir[1] - out[1]) * turned,
      out[2] + (opts.intoDir[2] - out[2]) * turned,
    ] as const;
    const size = Math.hypot(way[0], way[1], way[2]);
    if (!Number.isFinite(size) || size <= 1e-6) {
      throw new Error(
        "buildAnimalEyeDiveTrack: intoDir must not be zero or antiparallel to camera approach",
      );
    }
    const away = Math.exp(Math.log(far) + (Math.log(near) - Math.log(far)) * closing);
    const lens: [number, number, number] = [
      round3(opts.pupilOffset[0] + (way[0] / size) * away),
      round3(opts.pupilOffset[1] + (way[1] / size) * away),
      round3(opts.pupilOffset[2] + (way[2] / size) * away),
    ];
    const aimed = smoothRange(x, 0, 0.45);
    const spot: [number, number, number] = [
      opts.wideTarget[0] -
        opts.eyeAt[0] +
        (opts.pupilOffset[0] - opts.wideTarget[0] + opts.eyeAt[0]) * aimed,
      opts.wideTarget[1] -
        opts.eyeAt[1] +
        (opts.pupilOffset[1] - opts.wideTarget[1] + opts.eyeAt[1]) * aimed,
      opts.wideTarget[2] -
        opts.eyeAt[2] +
        (opts.pupilOffset[2] - opts.wideTarget[2] + opts.eyeAt[2]) * aimed,
    ];
    const angle = Math.exp(Math.log(startFov) + (Math.log(endFov) - Math.log(startFov)) * closing);
    keys.push({
      t: round3(startTime + x * opts.duration),
      p: { target: eyeAnchor, offset: lens },
      l: {
        target: eyeAnchor,
        offset: frameSpot(lens, spot, 0.5, 0.47 + 0.03 * aimed, angle, aspect),
      },
      fov: round3(angle),
      wave: 0,
      ...(n === 0 ? { cut: true } : { ease: "linear" }),
    });
  }

  return { keys, far, near };
}
