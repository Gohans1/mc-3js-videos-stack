import * as THREE from "three";

import type { PlannedStop } from "./planned-stop";

export interface Stretch {
  from: THREE.Vector3;
  to: THREE.Vector3;
  start: number;
  end: number;
  pace: number;
  stride: number;
  wait: number;
}

export interface Body {
  leg: number;
  delay: number;
  tempo: number;
  side: 1 | -1;
}

const ADULT_LEG = 0.86;
const WALK = { up: 1.2, down: 1 };
const RUN = { up: 1.5, down: 1.3 };
const RAMP_SHARE = 0.46;
const DELAY_SHARE = 0.1;
const FIRST_SHARE = 0.25;
const WAIT_SHARE = 0.35;
const ABOUT_WIDTH = 2;
const CRAMPED = 0.3;
const OVER_PACE = 1.35;
const OVER_MEAN = 1.1;
const KNOT_OVER = 1.25;
const CORNER_SLOWS = 0.35;
const CORNER = 0.7;
const CORNER_SHARE = 0.45;
export const REVERSAL = THREE.MathUtils.degToRad(120);
const STEP_POWER = 0.58;
const BRAKE_STEP_POWER = { walk: 0.45, run: 0.9 };
const SETTLE = 0.15;
const BRAKE_STRIDE_LEAST = { walk: 0.65, run: 0.5 };
const PHASE_HZ = 120;
const HEADING_HZ = 60;
const HEADING_WINDOW = 6;
const TRUNK_LEADS = 0.2;

const smooth = (u: number) => u * u * (3 - 2 * u);
const area = (u: number) => u * u * u - (u * u * u * u) / 2;
const flat = (a: THREE.Vector3, b: THREE.Vector3) => new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();

function pathOf(stretches: Stretch[], leg: number, side: number) {
  const points = [stretches[0]!.from.clone()];
  const lengths = [0];
  const knots = [0];
  const push = (p: THREE.Vector3) => {
    const step = p.distanceTo(points.at(-1)!);
    if (step < 1e-6) return;
    lengths.push(lengths.at(-1)! + step);
    points.push(p);
  };
  const dirs = stretches.map((s) => flat(s.from, s.to));
  const bisector = (k: number) => {
    if (k <= 0 || k >= dirs.length) return null;
    const [a, b] = [dirs[k - 1]!, dirs[k]!];
    return a.angleTo(b) > REVERSAL
      ? new THREE.Vector3(a.z, 0, -a.x).multiplyScalar(side * ABOUT_WIDTH)
      : a.clone().add(b).normalize();
  };
  const reach = (k: number) =>
    Math.min(
      (CORNER * leg) / ADULT_LEG,
      ...[stretches[k - 1]!, stretches[k]!].map((s) => CORNER_SHARE * s.from.distanceTo(s.to)),
    );
  const bend = (a: THREE.Vector3, b: THREE.Vector3, ta: THREE.Vector3, tb: THREE.Vector3) => {
    for (let i = 1; i <= 16; i++) {
      const u = i / 16;
      const u2 = u * u;
      const u3 = u2 * u;
      push(
        a
          .clone()
          .multiplyScalar(2 * u3 - 3 * u2 + 1)
          .addScaledVector(ta, u3 - 2 * u2 + u)
          .addScaledVector(b, 3 * u2 - 2 * u3)
          .addScaledVector(tb, u3 - u2),
      );
    }
  };
  stretches.forEach((s, k) => {
    const along = s.to.clone().sub(s.from).normalize();
    const into = bisector(k);
    const out = bisector(k + 1);
    if (into) {
      const d = reach(k);
      bend(s.from, s.from.clone().addScaledVector(along, d), into.multiplyScalar(d), along.clone().multiplyScalar(d));
    }
    if (out) {
      const d = reach(k + 1);
      const a = s.to.clone().addScaledVector(along, -d);
      push(a);
      bend(a, s.to, along.clone().multiplyScalar(d), out.multiplyScalar(d));
    } else push(s.to.clone());
    knots.push(lengths.at(-1)!);
  });
  const find = (s: number) => {
    let lo = 0;
    let hi = lengths.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lengths[mid]! <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return {
    knots,
    at(s: number, out: THREE.Vector3) {
      const i = find(s);
      const u = (s - lengths[i]!) / (lengths[i + 1]! - lengths[i]!);
      return out.lerpVectors(points[i]!, points[i + 1]!, THREE.MathUtils.clamp(u, 0, 1));
    },
    yaw(s: number) {
      const i = find(s);
      return Math.atan2(points[i + 1]!.x - points[i]!.x, points[i + 1]!.z - points[i]!.z);
    },
  };
}

interface Span {
  t: number;
  span: number;
  s: number;
  from: number;
  cruise: number;
  to: number;
  up: number;
  down: number;
}

export function walkThrough(
  stretches: Stretch[],
  wanted: { start: boolean; end: boolean },
  body: Body,
  short: boolean,
) {
  const path = pathOf(stretches, body.leg, body.side);
  const ref = Math.min(...stretches.map((s) => s.pace));
  const starts = stretches[0]!.start;
  const ends = stretches.at(-1)!.end;
  const first = stretches[0]!.end - starts;
  const dirs = stretches.map((s) => flat(s.from, s.to));
  const knotSpeed = (mean: number[], k: number) => {
    const a = mean[k - 1]!;
    const b = mean[k]!;
    const corner = dirs[k - 1]!.angleTo(dirs[k]!) / REVERSAL;
    return Math.min((2 * a * b) / (a + b), KNOT_OVER * Math.min(a, b)) * (1 - CORNER_SLOWS * corner);
  };
  const runs = (pace: number) => THREE.MathUtils.smoothstep(pace / Math.sqrt(9.81 * body.leg), 0.6, 1);
  const ramp = (pace: number, change: number, speeding: boolean) => {
    const running = runs(pace);
    const way = speeding ? "up" : "down";
    const full = THREE.MathUtils.lerp(WALK[way], RUN[way], running);
    const share = THREE.MathUtils.clamp(Math.abs(change) / pace, 0.35, 1);
    return full * share * body.tempo * Math.sqrt(body.leg / ADULT_LEG);
  };
  const profile = (rest: { start: boolean; end: boolean }): Span[] => {
    const delay = rest.start
      ? Math.max(
          Math.min(body.delay, (ends - starts) * DELAY_SHARE, first * FIRST_SHARE),
          Math.min(stretches[0]!.wait, first * WAIT_SHARE),
        )
      : 0;
    const spanOf = stretches.map((s, k) => s.end - s.start - (k ? 0 : delay));
    const mean = spanOf.map((span, k) => (path.knots[k + 1]! - path.knots[k]!) / span);
    return stretches.map((stretch, k) => {
      const span = spanOf[k]!;
      const length = path.knots[k + 1]! - path.knots[k]!;
      const from = k ? knotSpeed(mean, k) : rest.start ? 0 : null;
      const to = k < stretches.length - 1 ? knotSpeed(mean, k + 1) : rest.end ? 0 : null;
      let cruise = mean[k]!;
      const most = Math.max(stretch.pace * OVER_PACE, cruise * OVER_MEAN);
      let up = 0;
      let down = 0;
      for (let i = 0; i < 4; i++) {
        up = from === null ? 0 : ramp(stretch.pace, cruise - from, cruise > from);
        down = to === null ? 0 : ramp(stretch.pace, to - cruise, to > cruise);
        const owed = (most - (from ?? 0)) * up + (most - (to ?? 0)) * down;
        const fit = Math.min(
          1,
          (RAMP_SHARE * span) / Math.max(up + down, 1e-6),
          (2 * (most * span - length)) / Math.max(owed, 1e-6),
        );
        up *= fit;
        down *= fit;
        cruise = (length - ((from ?? 0) * up) / 2 - ((to ?? 0) * down) / 2) / (span - up / 2 - down / 2);
      }
      return {
        t: stretch.start + (k ? 0 : delay),
        span,
        s: path.knots[k]!,
        from: from ?? cruise,
        cruise,
        to: to ?? cruise,
        up,
        down,
      };
    });
  };
  const cramped = (given: number, speed: number, pace: number, speeding: boolean) =>
    given < CRAMPED * Math.min(1, speed / pace) * ramp(pace, speed, speeding);
  let rest = wanted;
  let spans = profile(rest);
  if (rest.start && cramped(spans[0]!.up, spans[0]!.cruise, stretches[0]!.pace, true)) {
    rest = { ...rest, start: false };
    spans = profile(rest);
  }
  if (rest.end && cramped(spans.at(-1)!.down, spans.at(-1)!.cruise, stretches.at(-1)!.pace, false)) {
    rest = { ...rest, end: false };
    spans = profile(rest);
  }
  const spanAt = (t: number) => spans.findLast((s) => s.t <= t) ?? spans[0]!;

  const speed = (t: number) => {
    if (t < spans[0]!.t) return rest.start ? 0 : spans[0]!.from;
    if (t >= ends) return rest.end ? 0 : spans.at(-1)!.to;
    const { t: t0, span, from, cruise, to, up, down } = spanAt(t);
    const x = t - t0;
    if (x < up) return from + (cruise - from) * smooth(x / up);
    if (x > span - down) return cruise + (to - cruise) * smooth((x - (span - down)) / down);
    return cruise;
  };
  const along = (t: number) => {
    const { t: t0, span, s, from, cruise, to, up, down } = spanAt(t);
    const x = THREE.MathUtils.clamp(t - t0, 0, span);
    if (x < up) return s + from * x + (cruise - from) * up * area(x / up);
    let done = s + ((from + cruise) / 2) * up + cruise * (Math.min(x, span - down) - up);
    const braking = x - (span - down);
    if (braking > 0) done += cruise * braking + (to - cruise) * down * area(braking / down);
    return done;
  };

  const lastRuns = THREE.MathUtils.smoothstep(runs(spans.at(-1)!.cruise), 0.5, 1);
  const braked = ({ walk, run }: { walk: number; run: number }) => THREE.MathUtils.lerp(walk, run, lastRuns);
  const brakePower = braked(BRAKE_STEP_POWER);
  const strideLeast = braked(BRAKE_STRIDE_LEAST);
  const brakesAt = 1 - spans.at(-1)!.down / (ends - starts);
  const eases = [braked({ walk: 0.3, run: brakesAt }), braked({ walk: 0.7, run: (1 + brakesAt) / 2 })] as const;
  const gait = (t: number) => {
    const late = rest.end ? THREE.MathUtils.smoothstep((t - starts) / (ends - starts), ...eases) : 0;
    return Math.min(1, (speed(t) / ref) ** THREE.MathUtils.lerp(STEP_POWER, brakePower, late));
  };
  const braking = (t: number) => rest.end && t > ends - spans.at(-1)!.down;
  const stepping = (t: number) =>
    braking(t) ? Math.max(gait(t), strideLeast) : gait(t);
  const table = (hz: number) => {
    const n = Math.max(1, Math.ceil((ends - starts) * hz));
    return { n, dt: (ends - starts) / n };
  };
  const read = (values: Float64Array, dt: number, t: number) => {
    const x = THREE.MathUtils.clamp((t - starts) / dt, 0, values.length - 1);
    const i = Math.min(values.length - 2, Math.floor(x));
    return values[i]! + (values[i + 1]! - values[i]!) * (x - i);
  };
  const stretchAt = (t: number) => stretches.findLast((s) => s.start <= t) ?? stretches[0]!;
  const phases = table(PHASE_HZ);
  const cycles = new Float64Array(phases.n + 1);
  for (let i = 1; i <= phases.n; i++) {
    const t = starts + (i - 0.5) * phases.dt;
    const stride = stretchAt(t).stride * (short ? stepping(t) : 1);
    cycles[i] = cycles[i - 1]! + (stride > 1e-6 ? (along(starts + i * phases.dt) - along(starts + (i - 1) * phases.dt)) / stride : 0);
  }

  const headings = table(HEADING_HZ);
  const raw = new Float64Array(headings.n + 1);
  for (let i = 0; i <= headings.n; i++) {
    const yaw = path.yaw(along(starts + i * headings.dt));
    const last = i ? raw[i - 1]! : yaw;
    raw[i] = last + Math.atan2(Math.sin(yaw - last), Math.cos(yaw - last));
  }
  const yaws = raw.map((_, i) => {
    let sum = 0;
    for (let j = i - HEADING_WINDOW; j <= i + HEADING_WINDOW; j++)
      sum += raw[THREE.MathUtils.clamp(j, 0, headings.n)]!;
    return sum / (2 * HEADING_WINDOW + 1);
  });

  const eased = (share: (t: number) => number) => (t: number) =>
    short
      ? Math.min(
          share(t),
          rest.start ? smooth(THREE.MathUtils.clamp((t - spans[0]!.t) / SETTLE, 0, 1)) : 1,
          rest.end ? smooth(THREE.MathUtils.clamp((ends - t) / SETTLE, 0, 1)) : 1,
        )
      : 1;

  return {
    starts,
    ends,
    rest,
    setsOff: spans[0]!.t,
    speed,
    cruise: (t: number) => spanAt(t).cruise,
    lost: (t: number) => {
      const span = spanAt(t);
      const { pace } = stretchAt(t);
      const up = wanted.start && span === spans[0] ? span.t - starts + ramp(pace, pace, true) / 2 : 0;
      return up + (wanted.end && span === spans.at(-1) ? ramp(pace, pace, false) / 2 : 0);
    },
    shortens: (t: number) => lastRuns > 0 && short && gait(t) < 0.999,
    left: (t: number) => path.knots.at(-1)! - along(t),
    point: (t: number, out: THREE.Vector3) => path.at(along(t), out),
    heading: (t: number) => read(yaws, headings.dt, t + TRUNK_LEADS),
    cycles: (t: number) => read(cycles, phases.dt, t),
    travel: (t: number) => read(yaws, headings.dt, t),
    gait: eased(gait),
    stepping: eased(stepping),
  };
}

export type Walk = ReturnType<typeof walkThrough>;

export interface Step {
  stretch: Stretch | null;
  cut: boolean;
  hidden: boolean;
  moving: boolean;
  replaced: boolean;
}

export interface Chain {
  walk: Walk;
  first: number;
  last: number;
  before: number | null;
  after: number | null;
  stop: PlannedStop | null;
  sunk: ((t: number) => number) | null;
  phase: number | null;
  go: { lead: 0 | 1; land: number } | null;
}

export function planWalks(steps: Step[], body: Body): (Chain | null)[] {
  const kept = steps.flatMap((step, i) => (step.replaced ? [] : [i]));
  const chains = link(
    kept.map((i) => steps[i]!),
    body,
  );
  for (const chain of new Set(chains))
    if (chain)
      for (const end of ["first", "last", "before", "after"] as const)
        if (chain[end] !== null) chain[end] = kept[chain[end]]!;
  const out: (Chain | null)[] = steps.map(() => null);
  kept.forEach((i, k) => (out[i] = chains[k]!));
  steps.forEach((step, i) => step.replaced && (out[i] = out[i - 1] ?? null));
  return out;
}

function link(steps: Step[], body: Body): (Chain | null)[] {
  const out: (Chain | null)[] = steps.map(() => null);
  const standing = (i: number, by: 1 | -1) => {
    for (let k = i + by; k >= 0 && k < steps.length; k += by) {
      const step = steps[k]!;
      if (step.hidden || (by > 0 ? step.cut : steps[k + 1]!.cut)) return null;
      if (!step.stretch) return step.moving ? null : k;
    }
    return null;
  };
  for (let i = 0; i < steps.length; i++) {
    const head = steps[i]!;
    if (!head.stretch) continue;
    let j = i;
    while (steps[j + 1]?.stretch && !steps[j + 1]!.cut) j++;
    const prev = steps[i - 1];
    const next = steps[j + 1];
    const rest = {
      start: Boolean(prev && !prev.hidden && !prev.moving && !head.cut),
      end: Boolean(next && !next.hidden && !next.moving && !next.cut),
    };
    const before = rest.start ? standing(i, -1) : null;
    const after = rest.end ? standing(j, 1) : null;
    const stretches = steps.slice(i, j + 1).map((step) => step.stretch!);
    const walk = (ends: { start: boolean; end: boolean }) =>
      walkThrough(stretches, ends, body, before !== null || after !== null);
    const chain = { walk: walk(rest), first: i, last: j, before, after, stop: null, sunk: null, phase: null, go: null };
    for (let k = i; k <= j; k++) out[k] = chain;
    i = j;
  }
  return out;
}
