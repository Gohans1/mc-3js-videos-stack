import * as THREE from "three";

import { fuse, prop } from "./kit";
import type { Materials } from "./materials";

const CUTLERY = "models/kitchen/cutlery.glb";

export async function loadTableware(m: Materials) {
  const steel = (file: string, long: number, opts: Parameters<typeof prop>[1] = {}) => prop(file, { long, skin: m.chrome, ...opts });
  const [fork, spoon, knife, servingSpoon, tongs] = await Promise.all([
    steel(CUTLERY, 0.2, { keep: (n) => n === "Object_10" }),
    steel(CUTLERY, 0.195, { keep: (n) => n === "Object_8" }),
    steel(CUTLERY, 0.225, { keep: (n) => n === "Object_12", turn: [0, 0, Math.PI / 2] }),
    steel(CUTLERY, 0.31, { keep: (n) => n === "Object_6" }),
    steel("models/kitchen/tongs.glb", 0.25, { turn: [-2.0462, 0.7554, -0.766] }),
  ]);
  return { fork: fuse(fork, "Fork"), spoon: fuse(spoon, "Spoon"), knife: fuse(knife, "Knife"), servingSpoon: fuse(servingSpoon, "Serving spoon"), tongs: fuse(tongs, "Tongs") } satisfies Record<string, THREE.Group>;
}
export type Tableware = Awaited<ReturnType<typeof loadTableware>>;
