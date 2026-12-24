import type { Scene } from "../stage";

/** Loaded one group at a time, so a scene's page holds only its own code. */
export const GROUPS: Record<string, () => Promise<{ scenes: Scene[] }>> = {
  build: () => import("./build"),
  effect: () => import("./effect"),
  light: () => import("./light"),
  material: () => import("./material"),
  nature: () => import("./nature"),
  sky: () => import("./sky"),
};
