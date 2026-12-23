import type * as THREE from "three";

import data from "./data/lights.json";
import { PARTS } from "./parts";

export { buildOfficeTower, END, loadDaySky, type LeftOut, type OfficeTower, type OfficeTowerOptions, reflectSky, SET_SKIES, SET_TARGET, type SetName, shotAt, SHOTS, type Sign, SIGNS, SKY } from "./world";
export { OFFICE_TOWER_LIGHTING, OFFICE_TOWER_LIGHTS, OFFICE_TOWER_LOOK, OFFICE_TOWER_POST, setupIndoorGI, setupLookdev } from "./lookdev";
export { PARTS } from "./parts";
export { MATERIALS, swatch } from "./materials";
export { COSTUMES } from "./actors";
export { WORLD_DIR, worldUrl } from "./url";

export const LIGHT_SETUPS = Object.fromEntries(data.keys.map((key) => [key.id, key]));

export function loadPart(renderer: THREE.WebGLRenderer, id: string) {
  const entry = PARTS[id];
  if (!entry) throw new Error(`office-tower has no part "${id}"`);
  return entry.load(renderer);
}
