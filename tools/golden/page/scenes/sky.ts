import { createSkyDome, SKY_PRESETS } from "film-stage/sky";

import type { Scene } from "../stage";

export const scenes: Scene[] = Object.keys(SKY_PRESETS).map((id) => ({
  id: `film-stage/sky/dome/${id}`,
  covers: ["film-stage/sky#createSkyDome"],
  build({ scene, camera }) {
    scene.add(createSkyDome({ preset: id as never, radius: 400 }).mesh);
    camera.position.set(0, 2, 0);
    camera.lookAt(0, 2.16, -1);
  },
}));
