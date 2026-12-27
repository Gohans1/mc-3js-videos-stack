import { type AreaName, buildKoreaBorder, type Daylight } from "film-worlds/korea-border";
import type * as THREE from "three";

import { EDIT } from "./edit";

export const SET_TARGET: [number, number, number] = [0, 0, 0];

const DAYLIGHT: Partial<Record<AreaName, Daylight>> = { dmz: "day", jsa: "day", yalu: "sunset", tumen: "day", checkpoint: "day" };

const SHOTS = EDIT.shots as unknown as { t: number; area: AreaName; clock?: number }[];

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const place = await buildKoreaBorder(renderer, { areas: SHOTS.map((s) => s.area), daylight: DAYLIGHT, people: true });
  return {
    ...place,
    ready: (scene: THREE.Scene) => place.ready(scene, renderer),
    update(t: number, shot: number) {
      const { area, t: start, clock = 0 } = SHOTS[shot]!;
      place.show(area);
      place.update(clock + t - start);
    },
  };
}
