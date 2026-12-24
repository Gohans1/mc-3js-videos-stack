import { type AreaName, buildAirport, type Daylight } from "film-worlds/airport";
import type * as THREE from "three";

import { EDIT } from "./edit";

export const SET_TARGET: [number, number, number] = [0, 0, 0];

const DAYLIGHT: Daylight = "day";

/** Each shot in src/timeline/shots.json names the area it plays in; only the areas named there are loaded. */
const SHOTS = EDIT.shots as unknown as { area: AreaName }[];

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const airport = await buildAirport(renderer, { areas: SHOTS.map((s) => s.area), daylight: DAYLIGHT, people: true });
  return {
    ...airport,
    ready: (scene: THREE.Scene) => airport.ready(scene, renderer),
    update(t: number, shot: number) {
      airport.show(SHOTS[shot]!.area);
      airport.update(t);
    },
  };
}
