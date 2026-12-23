import { buildSavannaHighway, PRESETS, SET_TARGET, type SavannaHighwayOptions } from "film-worlds/savanna-highway";
import type * as THREE from "three";

export { SET_TARGET };

const PLACE: SavannaHighwayOptions = {
  ...PRESETS.film,
  grass: "follow",
  built: undefined,
  mood: undefined,
  without: ["people", "overlays"],
};

const DAY: { from: number; at: number; light?: number }[] = [
  { from: 0, at: 4.97783 },
  { from: 2.4, at: 8.01605 },
  { from: 4.8, at: 37.01605 },
  { from: 7.2, at: 38.01605 },
  { from: 9.6, at: 18.11605, light: 18.11605 },
];

const moment = (t: number) => {
  const shot = DAY.findLast((s) => t >= s.from) ?? DAY[0]!;
  const clock = shot.at + (t - shot.from);
  return { clock, light: shot.light ?? clock };
};

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const world = await buildSavannaHighway(renderer, null, PLACE);
  return {
    ...world,
    update: (t: number) => world.update(moment(t).clock),
    afterCamera: (camera: THREE.Camera, t: number) => world.afterCamera(camera, moment(t).clock),
    light: (...[look, scene, camera, t]: Parameters<typeof world.light>) => world.light(look, scene, camera, moment(t).light),
  };
}
