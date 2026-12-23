import * as THREE from "three";

export interface ClimbStep {
  from: number;
  perMetre: number;
}

export const isSheer = (from: THREE.Vector3, to: THREE.Vector3) =>
  Math.abs(to.y - from.y) > Math.hypot(to.x - from.x, to.z - from.z);

export function climbSteps(
  legs: { act: string; from: THREE.Vector3; to: THREE.Vector3 }[],
  climbs: (act: string) => { rise: number; speed: number; duration: number } | null,
): (ClimbStep | null)[] {
  const moves = new Set(legs.filter((l) => l.from.distanceTo(l.to) >= 0.01).map((l) => l.act));
  let phase = 0;
  let last: string | undefined;
  return legs.map(({ act, from, to }) => {
    const found = climbs(act);
    if (act !== last) phase = 0;
    last = act;
    if (!found || !moves.has(act) || found.speed <= 0) return null;
    const down = isSheer(from, to) && (to.y - from.y) * found.rise < 0;
    const step = { from: phase, perMetre: (down ? -1 : 1) / found.speed };
    phase = THREE.MathUtils.euclideanModulo(phase + from.distanceTo(to) * step.perMetre, found.duration);
    return step;
  });
}
