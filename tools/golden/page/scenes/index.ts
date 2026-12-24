import type { Scene } from "../stage";

/** Loaded one group at a time, so a scene's page holds only its own code. */
export const GROUPS: Record<string, () => Promise<{ scenes: Scene[] }>> = {
  sky: () => import("./sky"),
};
