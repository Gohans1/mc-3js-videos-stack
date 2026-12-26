import { type AreaName, buildAirport, type Daylight } from "film-worlds/airport";
import type * as THREE from "three";

import { EDIT } from "./edit";

export const SET_TARGET: [number, number, number] = [0, 0, 0];

const DAYLIGHT: Daylight = "day";

const SHOTS = EDIT.shots as unknown as { t: number; area: AreaName; clock?: number }[];

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const airport = await buildAirport(renderer, { areas: SHOTS.map((s) => s.area), daylight: DAYLIGHT, people: true });
  return {
    ...airport,
    ready: (scene: THREE.Scene) => airport.ready(scene, renderer),
    update(t: number, shot: number) {
      const { area, t: start, clock = 0 } = SHOTS[shot]!;
      airport.show(area);
      airport.update(clock + t - start);
    },
  };
}
