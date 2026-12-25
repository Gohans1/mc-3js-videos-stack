import { BLINKS, lidShut } from "./blinks";
import { FREEZE } from "./freeze";
import { hash } from "./hash";

const SACCADE = 0.05,
  LEAD = 0.06;
export const PURSUIT = { start: 0.15, lag: 0.1, catchup: [0.3, 0.6] };
const gainOf = (degPerS: number) => Math.min(0.98, Math.max(0.7, 0.98 - 0.0046 * (degPerS - 10)));
const avertOf = (i: number): [number, number] => {
  const h = hash(i, 5),
    s = hash(i, 6) < 0.5 ? -1 : 1,
    a = hash(i, 7);
  if (hash(i, 8) < 0.2) return [0, 0];
  return h < 0.39
    ? [s * (2 + 6 * a), 10 + 8 * a]
    : h < 0.68
      ? [s * (2 + 6 * a), -(8 + 6 * a)]
      : [s * (12 + 8 * a), -2 + 4 * a];
};
export const EYE = { yaw: 40, pitch: 30 };
export const REST_PITCH = -4.5;

const offsetOf = (i: number): [number, number] | null =>
  hash(i, 1) < 0.35
    ? null
    : [(hash(i, 2) < 0.5 ? -1 : 1) * (3 + 9 * hash(i, 3)), -5 + 8 * hash(i, 4)];
const smooth = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};
const clamp1 = (x: number) => Math.max(-1, Math.min(1, x));

type Span = [number, number];
const inSpan = (spans: Span[], t: number, pad = 0) => {
  for (let i = 0; i < spans.length; i++) if (t >= spans[i][0] && t <= spans[i][1] + pad) return true;
  return false;
};
type Num = number | ((t: number) => number);
const at = (x: Num, t: number) => (typeof x === "function" ? x(t) : x);
export function fixations(
  shifts: number[],
  end: number,
  {
    seed = 412,
    mean = 0.75 as Num,
    min = 0.25,
    pursuit = [] as Span[],
    freeze = (_t: number): number => 0,
  } = {},
) {
  const safeEnd = Number.isFinite(end) ? Math.max(0, end) : 0;
  const safeMin = Number.isFinite(min) ? Math.max(1e-3, min) : 0.25;
  let times: number[] = [];
  for (let t = 0, i = 1, kept = -1e9; t < safeEnd + 5; i++) {
    if (freeze(t) < 0.5 || t - kept >= FREEZE.look) {
      times.push(t);
      kept = t;
    }
    const rawM = at(mean, t);
    const m = Number.isFinite(rawM) ? Math.max(1e-3, rawM) : 0.75;
    const lo = Math.max(1e-3, Math.min(safeMin, 0.8 * m));
    const step = Math.max(1e-3, lo - (m - lo) * Math.log(Math.max(1e-9, 1 - hash(i, seed))));
    t += step;
  }
  times = times.filter((t) => !inSpan(pursuit, t, PURSUIT.lag));
  pursuit.forEach(([a, b], n) => {
    for (let t = a + PURSUIT.start, i = 0; t <= b; i++) {
      times.push(t);
      t += PURSUIT.catchup[0] + (PURSUIT.catchup[1] - PURSUIT.catchup[0]) * hash(i, 31 + n);
    }
  });
  for (const s of shifts.filter((x) => !inSpan(pursuit, x, PURSUIT.lag))) {
    for (let k = times.length - 1; k > 0; k--)
      if (Math.abs(times[k] - (s - LEAD)) < 0.2) times.splice(k, 1);
    times.push(s - LEAD);
  }
  return times.sort((a, b) => a - b);
}

export const BLINK = BLINKS.down + BLINKS.shut + BLINKS.up;
const blinkChance = (deg: number) => Math.min(1, Math.max(0, (deg - 15) / (33 - 15)));

export const LID = { down: 0.39, up: 0.6, open: 0.45, raise: 0.1 };
const rawStep = (u: number, down: boolean) => {
  if (down) {
    const z = 0.75,
      w = 4 / (z * LID.down),
      wd = w * Math.sqrt(1 - z * z);
    return (
      1 - Math.exp(-z * w * u) * (Math.cos(wd * u) + (z / Math.sqrt(1 - z * z)) * Math.sin(wd * u))
    );
  }
  const w = 6 / LID.up;
  return 1 - Math.exp(-w * u) * (1 + w * u);
};
const lidStep = (u: number, down: boolean) =>
  u <= 0 ? 0 : u >= LID.up ? 1 : rawStep(u, down) / rawStep(LID.up, down);
export const lidOpen = (lid: number) => (lid < 0 ? LID.open * lid : LID.raise * lid);

type GazeOpts = {
  seed?: number;
  mean?: Num;
  min?: number;
  wander?: Num;
  slow?: (t: number) => number;
  blinkedNear?: (t: number) => boolean;
  pursuit?: Span[];
  think?: (t: number) => number;
  freeze?: (t: number) => number;
};
export type GazeState = {
  look: [number, number];
  blink: number;
  lid: number;
  pursuing: boolean;
  thinking: boolean;
};
/** `off` belongs to its fixation and comes again: read it or keep it, do not write into it. */
export type Aim = (
  f: number,
  off: [number, number],
  mode?: "pursue" | "avert",
  body?: boolean,
) => [number, number];
export function gaze(shifts: number[], end: number, opts: GazeOpts = {}) {
  const quiet = opts.blinkedNear ?? (() => false),
    pursuit = opts.pursuit ?? [],
    think = opts.think ?? (() => 0);
  const times = fixations(shifts, end, opts);
  const wander = opts.wander ?? 1,
    slow = opts.slow ?? (() => 1),
    frozen = opts.freeze ?? (() => 0);
  const chase = times.map(
    (f) =>
      inSpan(pursuit, f - PURSUIT.start + 1e-6, PURSUIT.lag) &&
      pursuit.some(([a]) => f >= a + PURSUIT.start - 1e-6),
  );
  const averts = times.map((_, i) => avertOf(i)),
    strays: [number, number][] = [],
    STILL: [number, number] = [0, 0];
  const strayOf = (i: number): [number, number] => {
    const off = offsetOf(i);
    if (!off) return STILL;
    const k = at(wander, times[i]) * (1 - FREEZE.wander * frozen(times[i]));
    return [k * off[0], k * off[1]];
  };
  const now: [number, number] = [0, 0],
    was: [number, number] = [0, 0],
    turned: [number, number] = [0, 0],
    before: [number, number] = [0, 0];
  const eyeOf = (aim: Aim, i: number, t: number, body: boolean, out: [number, number]) => {
    i = Math.max(0, i);
    const f = times[i];
    if (chase[i] && !body) {
      const L = PURSUIT.lag;
      const base = aim(f - L, STILL, "pursue"),
        bx = base[0],
        by = base[1];
      const cur = aim(t - L, STILL, "pursue"),
        cx = cur[0],
        cy = cur[1];
      const back = aim(t - L - 0.05, STILL, "pursue");
      const g = gainOf(Math.hypot(cx - back[0], cy - back[1]) / 0.05);
      out[0] = bx + g * (cx - bx);
      out[1] = by + g * (cy - by);
      return out;
    }
    let seen: [number, number];
    if (chase[i]) seen = aim(f, STILL, "pursue", true);
    else if (think(f) > 0.5) seen = aim(f, averts[i], "avert", body);
    else seen = aim(f, (strays[i] ??= strayOf(i)), undefined, body);
    out[0] = seen[0];
    out[1] = seen[1];
    return out;
  };
  const height = (aim: Aim, i: number, lo: number, t: number) =>
    clamp1((i === lo ? now[1] : eyeOf(aim, i, t, false, turned)[1]) / EYE.pitch);
  return (
    t: number,
    aim: Aim,
    out: GazeState = { look: [0, 0], blink: 0, lid: 0, pursuing: false, thinking: false },
  ): GazeState => {
    let lo = 0,
      hi = times.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (times[m] <= t) lo = m;
      else hi = m - 1;
    }
    const u = t - times[lo],
      k = smooth(u / Math.max(1e-4, SACCADE * slow(times[lo])));
    eyeOf(aim, lo, t, false, now);
    if (u < SACCADE * 3) eyeOf(aim, lo - 1, t, false, was);
    else {
      was[0] = now[0];
      was[1] = now[1];
    }
    let blink = 0;
    for (let i = lo; i > 0 && t - times[i] < BLINK; i--) {
      if (quiet(times[i])) continue;
      const a = eyeOf(aim, i, t, true, turned),
        b = eyeOf(aim, i - 1, t, true, before);
      const depth = Math.min(
        1,
        Math.max(0, 2 * blinkChance(Math.hypot(a[0] - b[0], a[1] - b[1])) - hash(i, 9)),
      );
      blink = Math.max(blink, depth * lidShut(t - times[i]));
    }
    let j = lo;
    while (j > 0 && times[j] > t - LID.up) j--;
    let lid = height(aim, j, lo, t),
      prev = lid;
    for (let i = j + 1; i <= lo; i++) {
      const yi = height(aim, i, lo, t);
      lid += (yi - prev) * lidStep(t - times[i], yi < prev);
      prev = yi;
    }
    out.look[0] = clamp1((was[0] + (now[0] - was[0]) * k) / EYE.yaw);
    out.look[1] = clamp1((was[1] + (now[1] - was[1]) * k) / EYE.pitch);
    out.blink = blink;
    out.lid = lid;
    out.pursuing = chase[lo];
    out.thinking = !chase[lo] && think(times[lo]) > 0.5;
    return out;
  };
}

export const eyeTime = (f: number, nextKey: (x: number) => number | undefined) => {
  const x = f + LEAD;
  return Math.min(x + 0.5, Math.max(x, nextKey(x) ?? x));
};

export const anglesOf = ([x, y, z]: number[], near = 0.15): [number, number] | null =>
  Math.hypot(x, y, z) < near
    ? null
    : [(Math.atan2(x, z) * 180) / Math.PI, (Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI];
