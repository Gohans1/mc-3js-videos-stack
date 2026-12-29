import type * as THREE from "three";

import { PARTS } from "./parts";
import { orInstall } from "./url";

export { type Area, type Daylight, OUTSIDE } from "./area";
export { type AreaName, AREAS } from "./areas";
export { PARTS } from "./parts";
export type { Weather } from "./weather";
export { WORLD_DIR, worldUrl } from "./url";
export { type Airport, type AirportOptions, buildAirport, type Hour } from "./world";

export function loadPart(renderer: THREE.WebGLRenderer, id: string, opts: { people?: boolean } = {}) {
  const entry = PARTS[id];
  if (!entry) throw new Error(`airport has no part "${id}"`);
  return orInstall(`--part ${id}`, entry.load(renderer, opts));
}
