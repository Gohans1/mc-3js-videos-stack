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

    let p: unknown;
    let l: unknown;
    if (isTuple3(spec.look)) {
      const worldPos = orbitPoint(spec.look, spec.azDeg, spec.elDeg, spec.dist);
      p = worldPos.map(round6);
      l = spec.look.map(round6);
    } else {
      const delta = orbitPoint([0, 0, 0], spec.azDeg, spec.elDeg, spec.dist);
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
      l = {
        target: spec.look.target,
        ...(spec.look.offset !== undefined ? { offset: spec.look.offset.map(round6) } : {}),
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
