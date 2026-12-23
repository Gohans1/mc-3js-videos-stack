import { blinks } from "film-kit/blinks";
import * as THREE from "three";

import { getRealisticEyesHandle } from "./eyes";
import { ensureFaceMorphs, getLazyMorphRecord } from "./person";

export const LIDS = ["eyeBlinkLeft", "eyeBlinkRight"] as const;
export type Lids = Record<(typeof LIDS)[number], number>;
type ClipLids = (time: number) => (number | undefined)[];

const EYES_STILL = /death|dying|unconscious|sleep|dead(?!lift|pan|line)/i;
export const soundsStill = (...names: (string | undefined)[]) =>
  names.some((name) => name && EYES_STILL.test(name));

const shown = new WeakMap<THREE.Object3D, Readonly<Record<string, number>>>();

export const performedFace = (person: THREE.Object3D) => shown.get(person);
export const showFace = (person: THREE.Object3D, weights: Readonly<Record<string, number>>) =>
  shown.set(person, weights);
export const forgetFace = (person: THREE.Object3D) => shown.delete(person);

export function clipLids(person: THREE.Object3D, clip: THREE.AnimationClip): ClipLids | null {
  const sides: ((time: number) => number)[] = [];
  for (const track of clip.tracks) {
    const parsed = THREE.PropertyBinding.parseTrackName(track.name);
    if (parsed.propertyName !== "morphTargetInfluences") continue;
    const node = THREE.PropertyBinding.findNode(person, parsed.nodeName) as THREE.Mesh | null;
    const shapes = node?.morphTargetDictionary;
    if (!shapes) continue;
    const only = parsed.propertyIndex;
    const interpolant = (
      track as THREE.KeyframeTrack & { createInterpolant: () => THREE.Interpolant }
    ).createInterpolant();
    LIDS.forEach((shape, side) => {
      const index = shapes[shape];
      if (index === undefined) return;
      if (only !== undefined && (shapes[only] ?? Number(only)) !== index) return;
      const offset = only === undefined ? index : 0;
      sides[side] = (time) => interpolant.evaluate(time)[offset]!;
    });
  }
  return sides.length ? (time) => LIDS.map((_, side) => sides[side]?.(time)) : null;
}

export function naturalBlink(person: THREE.Object3D, phase: number, hydrate: boolean) {
  let blinkable = false;
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const shapes = o.morphTargetDictionary ?? getLazyMorphRecord(o.geometry)?.dictionary;
    if (shapes && LIDS[0] in shapes) blinkable = true;
  });
  if (!blinkable) return null;
  if (hydrate) ensureFaceMorphs(person);
  const slots: { weights: number[]; index: number; side: number }[] = [];
  const findSlots = () =>
    person.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      LIDS.forEach((shape, side) => {
        const index = o.morphTargetDictionary?.[shape];
        if (index !== undefined && o.morphTargetInfluences)
          slots.push({ weights: o.morphTargetInfluences, index, side });
      });
    });

  const eyes = getRealisticEyesHandle(person);
  const seed = 1 + Math.floor(phase * 1e5);
  let covered = 60;
  let curve = blinks(covered, { seed });
  const now = [0, 0];
  const lids: Lids = { eyeBlinkLeft: 0, eyeBlinkRight: 0 };

  return (t: number, open: boolean, drawn?: (number | undefined)[]) => {
    while (t > covered) curve = blinks((covered *= 2), { seed });
    const own = open ? curve(t) : 0;
    now[0] = lids.eyeBlinkLeft = drawn?.[0] ?? own;
    now[1] = lids.eyeBlinkRight = drawn?.[1] ?? own;
    if (!slots.length) findSlots();
    if (!slots.length) return;
    for (const slot of slots) slot.weights[slot.index] = now[slot.side]!;
    showFace(person, lids);
    eyes?.setBlinkOcclusion(now[0], now[1]);
  };
}
