import * as THREE from "three";

import type { Walk } from "./momentum";

export interface Strike {
  phase: number;
  ahead: number;
}

export interface Standing {
  ahead: [number, number];
  drop: number;
  plants: boolean;
}

export interface PlannedStop {
  lead: 0 | 1;
  from: number;
  land: number;
  until: number;
  cycles: (t: number) => number;
  settled: (t: number) => number;
}

const ADULT_LEG = 0.86;
const GLIDE = { least: 0.12, most: 0.45 };
const GLIDE_SHARE = 0.6;
const SHORTEST = 0.15;
const LAST_SWING = 0.4;
const STRETCHED = { nearest: 1.5, chosen: 3 };
const DEEP = 0.25;
const STAGGERED = 0.15;
const HOLDS_BACK = 0.3;
const SMOOTHSTEP_PEAK = 1.5;
const SINK = { seconds: 1.1, most: 0.6 };

export function whenever(walk: Walk, reached: (t: number) => boolean) {
  let lo = walk.setsOff;
  let hi = walk.ends;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (reached(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

export function sinking(walk: Walk, { drop }: Standing, leg: number) {
  if (drop <= DEEP) return null;
  const seconds = Math.min(SINK.seconds * drop, SINK.most) * Math.sqrt(leg / ADULT_LEG);
  const from = Math.max(walk.setsOff, walk.ends - seconds);
  return (t: number) => THREE.MathUtils.smootherstep(t, from, walk.ends);
}

export function plannedStop(
  walk: Walk,
  offset: number,
  strikes: readonly [Strike, Strike],
  standing: Standing,
  leg: number,
): PlannedStop | null {
  const size = leg / ADULT_LEG;
  const total = walk.left(walk.setsOff);
  if (total < SHORTEST * size) return null;
  const { ahead, drop } = standing;
  const deep = drop > DEEP;
  const staggered = deep && Math.abs(ahead[0] - ahead[1]) > STAGGERED * size;
  const planned = (front: 0 | 1 | null): PlannedStop | null => {
    const reaches =
      front === null
        ? (strikes[0].ahead + strikes[1].ahead - ahead[0] - ahead[1]) / 2
        : strikes[front].ahead - ahead[front];
    const glide = Math.min(
      THREE.MathUtils.clamp(reaches, GLIDE.least * size, GLIDE.most * size),
      GLIDE_SHARE * total,
    );
    const land = whenever(walk, (t) => walk.left(t) <= glide);
    const at = walk.cycles(land) + offset;
    const since = whenever(walk, (t) => walk.cycles(t) + offset >= at - (front === null ? STRETCHED.nearest : STRETCHED.chosen));
    const room = at - walk.cycles(since) - offset;
    const owed = strikes.map(({ phase }) => THREE.MathUtils.euclideanModulo(phase - at + 0.5, 1) - 0.5);
    const usable = owed.map((d) => (d < 0 && room < -2 * d ? d + 1 : d));
    const lead = front ?? (Math.abs(usable[0]!) <= Math.abs(usable[1]!) ? 0 : 1);
    const stretch = usable[lead]!;
    if (front !== null && -stretch * SMOOTHSTEP_PEAK > HOLDS_BACK * room) return null;
    return {
      lead,
      from: whenever(walk, (t) => walk.cycles(t) + offset + stretch * THREE.MathUtils.smoothstep(t, since, land) >= at + stretch - LAST_SWING),
      land,
      until: walk.ends,
      cycles: (t) => walk.cycles(t) + offset + stretch * THREE.MathUtils.smoothstep(t, since, land),
      settled: (t) => (t < land ? 0 : THREE.MathUtils.smoothstep(1 - walk.left(t) / glide, 0, 1)),
    };
  };
  return (staggered ? planned(ahead[0] > ahead[1] ? 0 : 1) : null) ?? planned(null);
}
