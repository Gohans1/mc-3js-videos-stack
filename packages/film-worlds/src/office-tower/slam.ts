import { createPhysicsTrack } from "film-physics/play";
import type { PhysicsTrack } from "film-physics/types";
import type * as THREE from "three";

import type { Desks } from "./desks";
import type { Building } from "./sets/building";
import baked from "./data/slam-physics.json";

export function buildSlam({ bossLoose: dressed }: Pick<Building, "bossLoose">, { bossLoose: furniture }: Pick<Desks, "bossLoose">) {
  const track = createPhysicsTrack(baked as unknown as PhysicsTrack);
  const bodies = Object.entries({ ...dressed, ...furniture }) as [string, THREE.Object3D][];
  const rest = bodies.map(([, o]) => ({ position: o.position.clone(), quaternion: o.quaternion.clone() }));
  const start = track.track.timeOffset ?? 0;
  return (t: number) => {
    if (t >= start) {
      for (const [name, o] of bodies) track.apply(name, t, o);
      return;
    }
    bodies.forEach(([, o], i) => {
      o.position.copy(rest[i]!.position);
      o.quaternion.copy(rest[i]!.quaternion);
    });
  };
}
