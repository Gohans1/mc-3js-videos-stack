export interface OrbitLookAnchor {
  target: string;
  offset?: readonly [number, number, number];
  space?: "world" | "local";
}

export type OrbitFocusSpec =
  | number
  | string
  | { point: readonly [number, number, number]; label?: string };

export interface OrbitKeySpec {
  t: number;
  look: readonly [number, number, number] | OrbitLookAnchor;
  azDeg: number;
  elDeg: number;
  dist: number;
  fov?: number;
  fstop?: number;
  autoFstop?: boolean;
  roll?: number;
  ease?: string;
  cut?: boolean;
  motion?: "smooth" | "linear" | "hold" | "orbit";
  anchor?: string;
  focus?: OrbitFocusSpec;
  reason?: string;
  screen?: readonly [number, number];
  aspect?: number;
}

export interface CameraPoseInput {
  p: readonly [number, number, number] | { x: number; y: number; z: number };
  l: readonly [number, number, number] | { x: number; y: number; z: number };
  fov: number;
  roll?: number;
}

export interface FramedCameraPose {
  p: [number, number, number];
  l: [number, number, number];
  fov: number;
}

export interface ScreenWorldRay {
  origin: [number, number, number];
  direction: [number, number, number];
  point: [number, number, number];
}

const DEG_TO_RAD = Math.PI / 180;

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function orbitPoint(
  center: readonly [number, number, number],
  azDeg: number,
  elDeg: number,
  dist: number,
): [number, number, number] {
  const az = azDeg * DEG_TO_RAD;
  const el = elDeg * DEG_TO_RAD;
  const cosEl = Math.cos(el);
  return [
    center[0] + Math.sin(az) * cosEl * dist,
    center[1] + Math.sin(el) * dist,
    center[2] + Math.cos(az) * cosEl * dist,
  ];
}

export function fstopFor(
  distMetres: number,
  opts: { minFstop?: number; maxFstop?: number; scale?: number } = {},
): number {
  const minFstop = opts.minFstop ?? 2;
  const maxFstop = Math.max(minFstop, opts.maxFstop ?? 16);
  const scale = opts.scale ?? 1.6;
  const safeDist = Number.isFinite(distMetres) && distMetres > 0 ? distMetres : 0;
  const raw = clamp(safeDist * scale, minFstop, maxFstop);
  return Math.round(raw * 10) / 10;
}

function isTuple3(
  look: readonly [number, number, number] | OrbitLookAnchor,
): look is readonly [number, number, number] {
  return Array.isArray(look);
}

function readPoint(
  v: readonly [number, number, number] | { x: number; y: number; z: number },
): [number, number, number] {
  return "x" in v ? [v.x, v.y, v.z] : [v[0], v[1], v[2]];
}

export function framePoint(
  pos: readonly [number, number, number],
  target: readonly [number, number, number],
  screenU = 0,
  screenV = 0,
  fovDeg = 50,
  aspect = 16 / 9,
): [number, number, number] {
  const dx = target[0] - pos[0];
  const dy = target[1] - pos[1];
  const dz = target[2] - pos[2];
  const dist = Math.hypot(dx, dy, dz);
  const su = Number.isFinite(screenU) ? screenU : 0;
  const sv = Number.isFinite(screenV) ? screenV : 0;
  if (!(dist > 1e-9) || (Math.abs(su) < 1e-12 && Math.abs(sv) < 1e-12)) {
    return [target[0], target[1], target[2]];
  }
  const safeAspect = Number.isFinite(aspect) && aspect > 1e-6 ? aspect : 16 / 9;
  const safeFov = clamp(Number.isFinite(fovDeg) ? fovDeg : 50, 1, 175);
  const k = Math.tan(safeFov * 0.5 * DEG_TO_RAD);
  const a = su * k * safeAspect;
  const b = sv * k;
  const s = ((dy / dist) * Math.hypot(a, b, 1)) / Math.hypot(1, b);
  const pitch = clamp(Math.asin(clamp(s, -1, 1)) - Math.atan2(b, 1), -1.55, 1.55);
  const yaw = Math.atan2(dx, -dz) - Math.atan2(a, Math.cos(pitch) - b * Math.sin(pitch));
  const cp = Math.cos(pitch);
  return [
    pos[0] + dist * Math.sin(yaw) * cp,
    pos[1] + dist * Math.sin(pitch),
    pos[2] - dist * Math.cos(yaw) * cp,
  ];
}

export function see(
  target: readonly [number, number, number],
  dist: number,
  azDeg: number,
  pitchDeg: number,
  screenU = 0,
  screenV = 0,
  fovDeg = 50,
  aspect = 16 / 9,
): FramedCameraPose {
  const p = orbitPoint(target, azDeg, pitchDeg, dist);
  const l = framePoint(p, target, screenU, screenV, fovDeg, aspect);
  return { p, l, fov: fovDeg };
}

export function screenToWorldRay(
  camPose: CameraPoseInput,
  u: number,
  v: number,
  dist = 1,
  aspect = 16 / 9,
): ScreenWorldRay {
  const origin = readPoint(camPose.p);
  const look = readPoint(camPose.l);
  const fx0 = look[0] - origin[0];
  const fy0 = look[1] - origin[1];
  const fz0 = look[2] - origin[2];
  const fLen = Math.hypot(fx0, fy0, fz0);
  const fx = fLen > 1e-9 ? fx0 / fLen : 0;
  const fy = fLen > 1e-9 ? fy0 / fLen : 0;
  const fz = fLen > 1e-9 ? fz0 / fLen : -1;

  let rx = -fz;
  let ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen > 1e-8) {
    rx /= rLen;
    rz /= rLen;
  } else {
    rx = 1;
    ry = 0;
    rz = 0;
  }
  let ux = ry * fz - rz * fy;
  let uy = rz * fx - rx * fz;
  let uz = rx * fy - ry * fx;

  const roll = camPose.roll ?? 0;
  if (Math.abs(roll) > 1e-9) {
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const nrx = rx * cr + ux * sr;
    const nry = ry * cr + uy * sr;
    const nrz = rz * cr + uz * sr;
    const nux = ux * cr - rx * sr;
    const nuy = uy * cr - ry * sr;
    const nuz = uz * cr - rz * sr;
    rx = nrx;
    ry = nry;
    rz = nrz;
    ux = nux;
    uy = nuy;
    uz = nuz;
  }

  const safeAspect = Number.isFinite(aspect) && aspect > 1e-6 ? aspect : 16 / 9;
  const safeFov = clamp(Number.isFinite(camPose.fov) ? camPose.fov : 50, 1, 175);
  const half = Math.tan(safeFov * 0.5 * DEG_TO_RAD);
  const sx = u * half * safeAspect;
  const sy = v * half;
  const dx = fx + rx * sx + ux * sy;
  const dy = fy + ry * sx + uy * sy;
  const dz = fz + rz * sx + uz * sy;
  const dLen = Math.hypot(dx, dy, dz) || 1;
  return {
    origin,
    direction: [dx / dLen, dy / dLen, dz / dLen],
    point: [origin[0] + dx * dist, origin[1] + dy * dist, origin[2] + dz * dist],
  };
}

export function compileOrbitKeys(specs: readonly OrbitKeySpec[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    if (!Number.isFinite(spec.t)) {
      throw new Error(`compileOrbitKeys: key ${i} has non-finite t (${spec.t})`);
    }
    if (i > 0 && spec.t <= specs[i - 1]!.t) {
      throw new Error(
        `compileOrbitKeys: timestamps must be strictly increasing (key ${i} t=${spec.t} <= ${specs[i - 1]!.t})`,
      );
    }
    if (!Number.isFinite(spec.azDeg) || !Number.isFinite(spec.elDeg) || !Number.isFinite(spec.dist) || spec.dist < 0) {
      throw new Error(`compileOrbitKeys: key ${i} has invalid spherical coordinates`);
    }

    const fov = spec.fov ?? 50;
    const aspect = spec.aspect ?? 16 / 9;
    let p: unknown;
    let l: unknown;
    if (isTuple3(spec.look)) {
      const worldPos = orbitPoint(spec.look, spec.azDeg, spec.elDeg, spec.dist);
      const worldLook = spec.screen
        ? framePoint(worldPos, spec.look, spec.screen[0], spec.screen[1], fov, aspect)
        : spec.look;
      p = worldPos.map(round6);
      l = worldLook.map(round6);
    } else {
      const delta = orbitPoint([0, 0, 0], spec.azDeg, spec.elDeg, spec.dist);
      const lookShift = spec.screen
        ? framePoint(delta, [0, 0, 0], spec.screen[0], spec.screen[1], fov, aspect)
        : null;
      const baseOffset = spec.look.offset ?? [0, 0, 0];
      p = {
        target: spec.look.target,
        offset: [
          round6(baseOffset[0] + delta[0]),
          round6(baseOffset[1] + delta[1]),
          round6(baseOffset[2] + delta[2]),
        ],
        ...(spec.look.space !== undefined ? { space: spec.look.space } : {}),
      };
      const lookOffset: [number, number, number] | undefined = lookShift
        ? [
            round6(baseOffset[0] + lookShift[0]),
            round6(baseOffset[1] + lookShift[1]),
            round6(baseOffset[2] + lookShift[2]),
          ]
        : spec.look.offset
          ? (spec.look.offset.map(round6) as [number, number, number])
          : undefined;
      l = {
        target: spec.look.target,
        ...(lookOffset !== undefined ? { offset: lookOffset } : {}),
        ...(spec.look.space !== undefined ? { space: spec.look.space } : {}),
      };
    }

    const row: Record<string, unknown> = {
      t: spec.t,
      p,
      l,
    };

    if (spec.fov !== undefined) row.fov = spec.fov;
    if (spec.fstop !== undefined) row.fstop = spec.fstop;
    else if (spec.autoFstop) row.fstop = fstopFor(spec.dist);
    if (spec.roll !== undefined) row.roll = spec.roll;
    if (spec.ease !== undefined) row.ease = spec.ease;
    if (spec.cut !== undefined) row.cut = spec.cut;
    if (spec.motion !== undefined) row.motion = spec.motion;
    if (spec.anchor !== undefined) row.anchor = spec.anchor;
    if (spec.focus !== undefined) row.focus = spec.focus;
    if (spec.reason !== undefined) row.reason = spec.reason;

    rows.push(row);
  }

  return rows;
}
