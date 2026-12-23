import * as THREE from "three";

import { turnSeconds } from "./turn-lead";

const HURRIED = 0.6;
const CARRIES = 0.4;
const TURN_AFTER_EYES = 0.3;
const RATE_STEP = 1e-3;

export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export interface Swing {
  from: number;
  to: number;
  cue: number;
  at: number;
  seconds: number;
  carry: number;
  looked: boolean;
}

export function swingFacing({ from, to, cue, at, seconds, carry }: Swing, t: number, veered = 0) {
  const x = THREE.MathUtils.clamp((t - cue) / CARRIES, 0, 1);
  const coasting = CARRIES * (x - 6 * x ** 3 + 8 * x ** 4 - 3 * x ** 5);
  return from + (to + veered - from) * THREE.MathUtils.smootherstep(t - at, 0, seconds) + carry * coasting;
}

interface SwingStart {
  facing: (t: number) => number;
  heading: number;
  target: number;
  cue: number;
  looked: boolean;
  onSpot: boolean;
  least: number;
}

export function swingTo({ facing, heading, target, cue, looked, onSpot, least }: SwingStart): Swing {
  const from = facing(cue) + heading;
  const angle = wrap(target - from);
  const brisk = turnSeconds(Math.abs(angle), 1);
  return {
    from,
    to: from + angle,
    cue,
    at: cue + (looked ? TURN_AFTER_EYES : 0),
    seconds: onSpot ? brisk : Math.max(least, HURRIED * brisk),
    carry: (facing(cue) - facing(cue - RATE_STEP)) / RATE_STEP,
    looked,
  };
}
