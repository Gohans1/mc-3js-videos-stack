import { through } from "./curve";

export type Pose = {
  root?: Record<string, number>;
  head?: number[];
  chest?: number[];
  body?: number[];
  uaL?: number[];
  uaR?: number[];
  laL?: number[];
  laR?: number[];
  ulL?: number[];
  ulR?: number[];
  llL?: number[];
  llR?: number[];
  [joint: string]: number[] | Record<string, number> | undefined;
};

/** The array of joint `j` in `out`, made where it is missing. */
export const jointOf = (out: Pose, j: string): number[] => (out[j] ??= [0, 0, 0]) as number[];
export const rootOf = (out: Pose): Record<string, number> => (out.root ??= {});

const NONE: Pose = {};
/** Zeroes what a reused `out` still holds from another second and neither `a` nor `b` writes. */
function clearOthers(out: Pose, a: Pose, b: Pose = NONE) {
  for (const j in out) {
    if (j === "root") {
      for (const r in out.root!)
        if (a.root?.[r] === undefined && b.root?.[r] === undefined) out.root![r] = 0;
    } else if (a[j] === undefined && b[j] === undefined) (out[j] as number[] | undefined)?.fill(0);
  }
}

const at = (p: Pose | null, j: string, i: number) =>
  p ? ((p[j] as number[] | undefined)?.[i] ?? 0) : null;
const atRoot = (p: Pose | null, r: string) => (p ? (p.root?.[r] ?? 0) : null);
const between = (
  vp: number | null,
  va: number | null,
  vb: number | null,
  vn: number | null,
  span: number[],
  t: number,
) => through(vp, va!, vb!, vn, span[0], span[1], span[2], span[3], t);

/** Every pose function takes the pose to write into last: hand in the same one each frame and
 *  nothing is allocated. `out` may be one of the inputs. */
export function throughPose(
  prev: Pose | null,
  a: Pose,
  b: Pose,
  next: Pose | null,
  span: number[],
  t: number,
  out: Pose = {},
): Pose {
  const root = rootOf(out);
  clearOthers(out, a, b);
  for (let from = a; ; from = b) {
    for (const r in from.root)
      if (from === a || a.root?.[r] === undefined)
        root[r] = between(atRoot(prev, r), atRoot(a, r), atRoot(b, r), atRoot(next, r), span, t);
    for (const j in from) {
      if (j === "root" || (from === b && a !== b && a[j] !== undefined)) continue;
      const o = jointOf(out, j);
      for (let i = 0; i < 3; i++)
        o[i] = between(at(prev, j, i), at(a, j, i), at(b, j, i), at(next, j, i), span, t);
    }
    if (from === b) return out;
  }
}

export function addPose(a: Pose, b: Pose, out: Pose = {}): Pose {
  const root = rootOf(out);
  clearOthers(out, a, b);
  for (const r in b.root) root[r] = (a.root?.[r] ?? 0) + b.root[r];
  for (const r in a.root) if (b.root?.[r] === undefined) root[r] = a.root[r];
  for (const j in b) {
    const v = b[j] as number[] | undefined;
    if (j === "root" || v === undefined) continue;
    const base = a[j] as number[] | undefined,
      o = jointOf(out, j);
    for (let i = 0; i < v.length; i++) o[i] = (base?.[i] ?? 0) + v[i];
    o.length = v.length;
  }
  for (const j in a) {
    const v = a[j] as number[] | undefined;
    if (j === "root" || v === undefined || b[j] !== undefined) continue;
    const o = jointOf(out, j);
    for (let i = 0; i < v.length; i++) o[i] = v[i];
    o.length = v.length;
  }
  return out;
}

export function scalePose(p: Pose, k: number, out: Pose = {}): Pose {
  clearOthers(out, p);
  for (const j in p) {
    if (p[j] === undefined) continue;
    if (j === "root") {
      const root = rootOf(out);
      for (const r in p.root!) root[r] = k * p.root![r];
      continue;
    }
    const v = p[j] as number[],
      o = jointOf(out, j);
    for (let i = 0; i < v.length; i++) o[i] = k * v[i];
    o.length = v.length;
  }
  return out;
}

export const mask =
  (spans: [number, number][], ramp = 0.3) =>
  (t: number) => {
    let w = 1;
    for (let i = 0; i < spans.length; i++) {
      const a = spans[i][0],
        b = spans[i][1];
      const u = t < a ? (a - t) / ramp : t > b ? (t - b) / ramp : 0;
      const k = Math.min(1, u),
        s = k * k * (3 - 2 * k);
      w = Math.min(w, s);
    }
    return w;
  };

export const unwrap = (deg: number, near: number) => deg - 360 * Math.round((deg - near) / 360);

const wrap = (d: number) => d - 360 * Math.round(d / 360);
/** Whether these angles read shorter the other way round: x and z half a turn on, y mirrored. */
const flips = (y: number) => !(Math.abs(wrap(y)) <= 90);
export function canonical(p: Pose, out: Pose = {}): Pose {
  clearOthers(out, p);
  for (const j in p) {
    if (p[j] === undefined) continue;
    if (j !== "root") {
      const a = p[j] as number[],
        o = jointOf(out, j);
      const x = a[0] ?? 0,
        y = a[1] ?? 0,
        z = a[2] ?? 0,
        flip = flips(y);
      o[0] = wrap(flip ? 180 - x : x);
      o[1] = wrap(flip ? y + 180 : y);
      o[2] = wrap(flip ? z + 180 : z);
      continue;
    }
    const from = p.root!,
      root = rootOf(out);
    for (const r in from) root[r] = from[r];
    if (from.rx == null && from.ry == null && from.rz == null) continue;
    const x = from.rx ?? 0,
      y = from.ry ?? 0,
      z = from.rz ?? 0,
      flip = flips(y);
    root.rx = wrap(flip ? 180 - x : x);
    root.ry = wrap(flip ? y + 180 : y);
    root.rz = wrap(flip ? z + 180 : z);
  }
  return out;
}
