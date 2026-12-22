import { blinks } from "film-kit/blinks";
import * as THREE from "three";

import { getRealisticEyesHandle } from "./eyes";
import { ensureFaceMorphs, getLazyMorphRecord } from "./person";

const LIDS = ["eyeBlinkLeft", "eyeBlinkRight"] as const;
const claims = new WeakMap<THREE.Object3D, () => number>();

export const claimNaturalLid = (person: THREE.Object3D) => claims.get(person)?.();

export function naturalBlink(person: THREE.Object3D, phase: number) {
  let blinkable = false;
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const shapes = o.morphTargetDictionary ?? getLazyMorphRecord(o.geometry)?.dictionary;
    if (shapes && LIDS[0] in shapes) blinkable = true;
  });
  if (!blinkable) return null;
  ensureFaceMorphs(person);
  const slots: { weights: number[]; index: number; side: number; wrote: number }[] = [];
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    LIDS.forEach((shape, side) => {
      const index = o.morphTargetDictionary?.[shape];
      if (index !== undefined && o.morphTargetInfluences)
        slots.push({ weights: o.morphTargetInfluences, index, side, wrote: 0 });
    });
  });

  const seed = 1 + Math.floor(phase * 1e5);
  let covered = 60;
  let curve = blinks(covered, { seed });
  let lid = 0;
  claims.set(person, () => {
    for (const slot of slots) slot.wrote = lid;
    return lid;
  });
  const shown = [0, 0];

  return (t: number, open: boolean) => {
    while (t > covered) curve = blinks((covered *= 2), { seed });
    lid = open ? curve(t) : 0;
    let ours = false;
    for (const slot of slots) {
      if (slot.weights[slot.index] === slot.wrote) {
        slot.weights[slot.index] = slot.wrote = lid;
        ours = true;
      }
      shown[slot.side] = slot.weights[slot.index]!;
    }
    if (ours) getRealisticEyesHandle(person)?.setBlinkOcclusion(shown[0]!, shown[1]!);
  };
}
