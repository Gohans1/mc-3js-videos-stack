import { loadPerson, type PersonLook } from "real-actor/person";
import * as THREE from "three";

import { eachTime, PERSON, relaxArms, shadowed, v, type V3 } from "./kit";
import { display } from "./shelf";
import type { Scene, Stage } from "./stage";

/** Every man of the cast shares one layout of clothes and face, so the one man on the shelf can wear them all. */
export const onShelf = (id: string) => (id.startsWith("Male_") ? "Male_Adult_08" : id);

export const MOVES = "motion/ual1/AnimationLibrary_Godot_Standard.gltf";

type View = "whole" | "head" | "eye" | "hand" | "feet";
const NEAR: Record<Exclude<View, "whole">, { bone: string; lift: V3; from: V3; away: number }> = {
  head: { bone: "mixamorigHead", lift: [0, 0.07, 0], from: [0.18, 0.04, 1], away: 0.85 },
  eye: { bone: "mixamorigHead", lift: [0.034, 0.075, 0.08], from: [0.1, 0.04, 1], away: 0.24 },
  hand: { bone: "mixamorigRightHandMiddle1", lift: [0, 0, 0], from: [-0.8, 0.12, 0.7], away: 0.6 },
  feet: { bone: "mixamorigHips", lift: [0, -0.85, 0], from: [0.5, 0.55, 0.9], away: 1.5 },
};

/** Stands the person under the display light, then moves the camera to the part that matters. */
export async function pose(stage: Stage, person: THREE.Object3D, view: View = "whole") {
  await display(stage, shadowed(person), { from: [0.3, 0.12, 1], room: 0.95 });
  if (view === "whole") return;
  const { bone, lift, from, away } = NEAR[view];
  const joint = person.getObjectByName(bone);
  if (!joint) throw new Error(`the person has no bone ${bone}`);
  const middle = joint.getWorldPosition(v(0, 0, 0)).add(v(...lift));
  stage.camera.position.copy(middle).addScaledVector(v(...from).normalize(), away);
  stage.camera.near = 0.01;
  stage.camera.lookAt(middle);
}

export type Man = THREE.Object3D;
export type Act = (t: number) => void;

/** One standing man changed by one export. The change may give back what moves him over time. */
export const man = (view: View, change: (person: Man, stage: Stage) => void | Act | Promise<void | Act>, look: PersonLook = {}): Scene["build"] => async (stage) => {
  const person = await loadPerson(PERSON, look);
  relaxArms(person);
  person.updateMatrixWorld(true);
  const act = await change(person, stage);
  await pose(stage, person, view);
  return eachTime(stage, (t) => act?.(t));
};

const part = (person: Man, kind: RegExp) => {
  const found: THREE.SkinnedMesh[] = [];
  person.traverse((child) => {
    const skin = child as THREE.SkinnedMesh;
    if (skin.isSkinnedMesh && kind.test((skin.material as THREE.Material).name)) found.push(skin);
  });
  if (!found[0]) throw new Error(`no skinned mesh of the person wears a material like ${kind}`);
  return found[0];
};
export const bodyOf = (person: Man) => part(person, /body/);
export const headOf = (person: Man) => part(person, /head/);
export const cardsOf = (person: Man) => part(person, /opacity/);
