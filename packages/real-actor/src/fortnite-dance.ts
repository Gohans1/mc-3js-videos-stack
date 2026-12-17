import type * as THREE from "three";

import {
  DEFAULT_DANCE,
  fortniteDanceAct,
  fortniteDanceClip,
  fortniteDanceFace,
  type FortniteDanceActOptions,
  type FortniteDanceOptions,
} from "./fortnite-dances";
import type { ActSpec } from "./perform";

export type { FortniteDanceActOptions, FortniteDanceOptions };

export const FORTNITE_DANCE_DURATION = DEFAULT_DANCE.data.duration;
export const FORTNITE_DANCE_CREDIT = DEFAULT_DANCE.credit;

export function fortniteDefaultDanceClip(
  person: THREE.Object3D,
  opts: FortniteDanceOptions = {},
): THREE.AnimationClip {
  return fortniteDanceClip(person, "default", opts);
}

export function fortniteDefaultDanceAct(
  person: THREE.Object3D,
  opts: FortniteDanceActOptions = {},
): ActSpec {
  return fortniteDanceAct(person, "default", opts);
}

export function fortniteDefaultDanceFace(t: number): Record<string, number> {
  return fortniteDanceFace("default", t);
}
