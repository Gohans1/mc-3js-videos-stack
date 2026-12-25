import type { Scene } from "../stage";

/** Loaded one group at a time, so a scene's page holds only its own code. */
export const GROUPS: Record<string, () => Promise<{ scenes: Scene[] }>> = {
  actor: () => import("./actor"),
  animal: () => import("./animal"),
  app: () => import("./app"),
  build: () => import("./build"),
  cut: () => import("./cut"),
  effect: () => import("./effect"),
  light: () => import("./light"),
  material: () => import("./material"),
  nature: () => import("./nature"),
  picture: () => import("./picture"),
  place: () => import("./place"),
  pose: () => import("./pose"),
  prop: () => import("./prop"),
  sky: () => import("./sky"),
  world: () => import("./world"),
};
