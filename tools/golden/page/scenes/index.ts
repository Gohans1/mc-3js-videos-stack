import type { Scene } from "../stage";

/** Loaded one group at a time, so a scene's page holds only its own code. */
export const GROUPS: Record<string, () => Promise<{ scenes: Scene[] }>> = {
  actor: () => import("./actor"),
  app: () => import("./app"),
  build: () => import("./build"),
  cut: () => import("./cut"),
  effect: () => import("./effect"),
  light: () => import("./light"),
  material: () => import("./material"),
  minecraft: () => import("./minecraft"),
  nature: () => import("./nature"),
  picture: () => import("./picture"),
  place: () => import("./place"),
  prop: () => import("./prop"),
  sky: () => import("./sky"),
  world: () => import("./world"),
};
