import * as THREE from "three";

import type { Walk } from "./momentum";

export interface Strike {
  phase: number;
  ahead: number;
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
const STRETCHED = 1.5;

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

export function plannedStop(
  walk: Walk,
  offset: number,
  strikes: readonly [Strike, Strike],
  standing: [number, number],
  leg: number,
): PlannedStop | null {
  const size = leg / ADULT_LEG;
  const total = walk.left(walk.setsOff);
  if (total < SHORTEST * size) return null;
  const reaches = (strikes[0].ahead + strikes[1].ahead - standing[0] - standing[1]) / 2;
  const glide = Math.min(
    THREE.MathUtils.clamp(reaches, GLIDE.least * size, GLIDE.most * size),
    GLIDE_SHARE * total,
  );
  const land = whenever(walk, (t) => walk.left(t) <= glide);
  const at = walk.cycles(land) + offset;
  const since = whenever(walk, (t) => walk.cycles(t) + offset >= at - STRETCHED);
  const room = at - walk.cycles(since) - offset;
  const owed = strikes.map(({ phase }) => THREE.MathUtils.euclideanModulo(phase - at + 0.5, 1) - 0.5);
  const usable = owed.map((d) => (d < 0 && room < -2 * d ? d + 1 : d));
  const lead = Math.abs(usable[0]!) <= Math.abs(usable[1]!) ? 0 : 1;
  const stretch = usable[lead]!;
  return {
    lead,
    from: whenever(walk, (t) => walk.cycles(t) + offset + stretch * THREE.MathUtils.smoothstep(t, since, land) >= at + stretch - LAST_SWING),
    land,
    until: walk.ends,
    cycles: (t) => walk.cycles(t) + offset + stretch * THREE.MathUtils.smoothstep(t, since, land),
    settled: (t) => (t < land ? 0 : THREE.MathUtils.smoothstep(1 - walk.left(t) / glide, 0, 1)),
  };
}
