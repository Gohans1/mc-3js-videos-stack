import * as THREE from "three";

const HEAD_AHEAD = [0.08, 0.18, 0.28, 0.38, 0.48, 0.58];
const CHEST_AHEAD = [0.05, 0.14, 0.23, 0.32];
const HEAD_MOST = 0.55;
const CHEST_MOST = 0.3;
export const turnSeconds = (angle: number, tempo: number) =>
  Math.max(0.35, (0.2 + (1.5 * angle) / Math.PI) * tempo);

export const hurries = (angle: number, seconds: number) => seconds < 0.6 * turnSeconds(angle, 1);

export function planTurns<L extends { turning: number; cue: { t: number }; end: number }>(
  legs: L[],
  turnOf: (leg: L, i: number) => { angle: number; tempo: number; most: number } | null,
) {
  legs.forEach((leg, i) => {
    const turn = turnOf(leg, i);
    if (!turn) return;
    const room = leg.end > leg.cue.t ? leg.end - leg.cue.t : Infinity;
    leg.turning = Math.min(turnSeconds(turn.angle, turn.tempo), room, turn.most);
  });
}

export interface Lead {
  head: number;
  chest: number;
}

export function turnLead(facingAt: (t: number) => number, t: number, until: number, out: Lead): Lead {
  const now = facingAt(t);
  const ahead = (moments: number[], most: number) => {
    let sum = 0;
    let last = now;
    let turned = 0;
    for (const seconds of moments) {
      const facing = facingAt(Math.min(t + seconds, until));
      turned += Math.atan2(Math.sin(facing - last), Math.cos(facing - last));
      last = facing;
      sum += THREE.MathUtils.clamp(turned, -most, most);
    }
    return sum / moments.length;
  };
  out.head = ahead(HEAD_AHEAD, HEAD_MOST);
  out.chest = (ahead(CHEST_AHEAD, HEAD_MOST) * CHEST_MOST) / HEAD_MOST;
  return out;
}
