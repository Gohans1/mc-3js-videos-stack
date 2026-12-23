import { buildOfficeTower, type OfficeTowerOptions, SET_TARGET, shotAt } from "film-worlds/office-tower";
import type * as THREE from "three";

import { EDIT, fromSource } from "./edit";

export { SET_TARGET };

const PLACE: OfficeTowerOptions = {
  people: true,
  without: [],
  signs: {},
};

const ONE_PER_SHOT_OF_SHOTS_JSON = [
  { shows: "tower and city", storySecond: 25.6 },
  { shows: "Owen's office", storySecond: 19.05 },
  { shows: "corridor through the glass", storySecond: 23.5 },
  { shows: "boss room", storySecond: 31.3 },
  { shows: "prison cell", storySecond: 36.5 },
];

export async function buildWorld(renderer: THREE.WebGLRenderer) {
  const place = await buildOfficeTower(renderer, PLACE);
  let storyNow = 0;
  return {
    ...place,
    update(t: number, shot: number) {
      const { storySecond } = ONE_PER_SHOT_OF_SHOTS_JSON[shot] ?? ONE_PER_SHOT_OF_SHOTS_JSON.at(-1)!;
      storyNow = storySecond + t - fromSource((EDIT.shots[shot] as { t: number }).t);
      place.update(storyNow, shotAt(storySecond));
    },
    afterCamera: (camera: THREE.Camera) => place.afterCamera?.(camera, storyNow),
  };
}
