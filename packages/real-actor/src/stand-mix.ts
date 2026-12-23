import * as THREE from "three";

import type { Chain } from "./momentum";

export interface Under {
  act: string;
  time: number;
  share: number;
  legs: number;
}

const NONE: Under[] = [];

export function standingUnder(chain: Chain | null, t: number, pose: (leg: number) => { act: string; time: number }) {
  if (!chain) return NONE;
  const { walk, before, after, stop } = chain;
  const upper = walk.gait(t);
  const legs = walk.stepping(t);
  const sunk = after === null ? undefined : chain.sunk?.(t);
  const settled = sunk === undefined ? (stop?.settled(t) ?? 0) : 0;
  if (!sunk && upper > 1 - 1e-4 && legs > 1 - 1e-4 && !settled) return NONE;
  const late =
    before === null
      ? 1
      : after === null
        ? 0
        : THREE.MathUtils.smoothstep((t - walk.starts) / (walk.ends - walk.starts), 0, 1);
  const first = (whole: number) => {
    const share = (1 - whole) * (1 - late);
    return share > 0 ? share / (whole + share) : 0;
  };
  const list: Under[] = [];
  const add = (leg: number, share: number, below: number) => {
    if (share > 0 || below > 0) list.push({ ...pose(leg), share, legs: below });
  };
  if (before !== null) add(before, first(upper), first(legs));
  if (after !== null) {
    add(after, sunk ?? (1 - upper) * late, sunk ?? (1 - legs) * late);
    add(after, 0, settled);
  }
  return list;
}

export function footfallAt(chain: Chain | null, t: number) {
  if (!chain) return null;
  const { go, stop, walk } = chain;
  if (stop && t >= stop.from && t <= stop.until)
    return { lead: stop.lead, land: stop.land - t, end: stop.until - t, low: chain.sunk !== null };
  if (go && t >= walk.starts && t < go.land) return { lead: go.lead, land: go.land - t, end: null, low: false };
  return null;
}
