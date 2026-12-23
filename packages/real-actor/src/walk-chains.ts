import type * as THREE from "three";

import { type Body, type Chain, planWalks } from "./momentum";
import { plannedStop, sinking, type Standing, type Strike, whenever } from "./planned-stop";
import { turnSeconds } from "./turn-lead";

const TRAVELS = 0.1;
const CARRIES = 0.1;
const RIDES = 2.5;
const DRIFT = 0.35;
const TURN_FIRST = 0.5;
const PASSING = 0.2;

export interface CueLeg {
  cue: { t: number; act: string; hide?: boolean; yaw?: number };
  from: THREE.Vector3;
  to: THREE.Vector3;
  end: number;
  fade: number;
}

export interface ActGait {
  speed: number;
  once: boolean;
  duration: number;
  carried: number;
  heading: number;
  asDrawn: boolean;
}

export function walkChains(
  legs: CueLeg[],
  gaitOf: (act: string) => ActGait,
  facedBefore: (i: number) => number,
  body: Body,
) {
  const stretchOf = (leg: CueLeg, i: number) => {
    const { speed: pace, once, duration, heading, asDrawn } = gaitOf(leg.cue.act);
    const run = Math.hypot(leg.to.x - leg.from.x, leg.to.z - leg.from.z);
    const seconds = leg.end - leg.cue.t;
    const walking =
      !leg.cue.hide &&
      !asDrawn &&
      !once &&
      pace >= TRAVELS &&
      duration > 0 &&
      run >= 0.01 &&
      seconds > 1e-3 &&
      run <= RIDES * pace * seconds;
    if (!walking) return null;
    const towards = Math.atan2(leg.to.x - leg.from.x, leg.to.z - leg.from.z) - heading;
    const turned = i && leg.cue.yaw === undefined ? towards - facedBefore(i) : 0;
    const angle = Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned)));
    const wait = angle > Math.PI / 2 ? TURN_FIRST * turnSeconds(angle, body.tempo) : 0;
    return { from: leg.from, to: leg.to, start: leg.cue.t, end: leg.end, pace, stride: pace * duration, wait };
  };
  return planWalks(
    legs.map((leg, i) => {
      const stretch = stretchOf(leg, i);
      const next = legs[i + 1];
      const { once, carried, speed: pace } = gaitOf(leg.cue.act);
      const shoved =
        !stretch && Math.hypot(leg.to.x - leg.from.x, leg.to.z - leg.from.z) > DRIFT * (leg.end - leg.cue.t);
      return {
        stretch,
        cut: leg.fade <= 0,
        hidden: Boolean(leg.cue.hide),
        moving: shoved || (once ? carried >= CARRIES : pace >= TRAVELS),
        replaced:
          !leg.cue.hide &&
          leg.fade > 0 &&
          next !== undefined &&
          next.cue.t - leg.cue.t <= 1e-3 &&
          Math.hypot(next.from.x - leg.from.x, next.from.z - leg.from.z) < 0.01,
      };
    }),
    body,
  );
}

export function planFootfalls(
  chains: (Chain | null)[],
  source: {
    side: 0 | 1;
    offset: (chain: Chain) => number;
    strikes: (leg: number) => readonly [Strike, Strike] | null;
    standing: (leg: number, t: number) => Standing;
  },
  leg: number,
) {
  for (const chain of new Set(chains)) {
    if (!chain) continue;
    const first = source.strikes(chain.first);
    if (first && chain.before !== null && chain.walk.rest.start) {
      const { walk } = chain;
      chain.phase = first[source.side].phase - PASSING;
      chain.go = { lead: source.side, land: whenever(walk, (t) => walk.cycles(t) >= PASSING) };
    }
    if (chain.after === null || !chain.walk.rest.end) continue;
    const strikes = source.strikes(chain.last);
    const standing = source.standing(chain.after, chain.walk.ends);
    chain.sunk = sinking(chain.walk, standing, leg);
    if (strikes && standing.plants)
      chain.stop = plannedStop(chain.walk, source.offset(chain), strikes, standing, leg);
  }
}
