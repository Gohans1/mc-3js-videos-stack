import type { Scene } from "../stage";

/** Loaded one group at a time, so a scene's page holds only its own code. */
export const GROUPS: Record<string, () => Promise<{ scenes: Scene[] }>> = {
  build: () => import("./build"),
  cut: () => import("./cut"),
  effect: () => import("./effect"),
  light: () => import("./light"),
  material: () => import("./material"),
  nature: () => import("./nature"),
  picture: () => import("./picture"),
  sky: () => import("./sky"),
};
