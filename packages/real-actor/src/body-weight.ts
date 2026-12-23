import * as THREE from "three";

import { type LegBones, legCorrector } from "./foot-leg";
import type { Walk } from "./momentum";
import type { Lead } from "./turn-lead";

const G = 9.81;
const AHEAD = 0.12;
const WINDOW = 0.2;
const TRUNK_SHARE = 0.5;
const MOST_PITCH = 0.2;
const MOST_ROLL = 0.14;
const EYES_LEVEL = 0.5;
const SHIFT = 0.025;
const SHIFT_BEFORE = 0.35;
const SHIFT_SECONDS = 0.7;
const UP = new THREE.Vector3(0, 1, 0);

export interface SetOff {
  walk: Walk;
  side: number;
}

export function bodyWeight(person: THREE.Object3D, walks: SetOff[], legs: [LegBones, LegBones] | null) {
  const bone = (name: string) => person.getObjectByName(`mixamorig${name}`) ?? null;
  const above = (names: string[], limb: string) =>
    names.map(bone).filter((b) => b !== null && !b.getObjectByName(`mixamorig${limb}`)) as THREE.Object3D[];
  const spine = above(["Spine", "Spine1", "Spine2"], "LeftUpLeg");
  const neck = above(["Neck", "Head"], "LeftShoulder");
  const hips = bone("Hips")!;
  const correct = legs && [legCorrector(legs[0]), legCorrector(legs[1])];
  const parent = new THREE.Quaternion();
  const world = new THREE.Quaternion();
  const rotate = (bones: THREE.Object3D[], axis: THREE.Vector3, angle: number) => {
    if (!angle) return;
    for (const b of bones) {
      b.parent!.getWorldQuaternion(parent);
      world.setFromAxisAngle(axis, angle / bones.length);
      b.quaternion.premultiply(parent).premultiply(world).premultiply(parent.invert()).normalize();
    }
  };
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const moved = new THREE.Vector3();
  const toes = [new THREE.Vector3(), new THREE.Vector3()];
  const left = new THREE.Vector3();
  const keep = new THREE.Quaternion();
  const up = new THREE.Vector3();
  const space = new THREE.Quaternion();
  const toWorld = (axis: THREE.Vector3) =>
    person.parent ? axis.applyQuaternion(person.parent.getWorldQuaternion(space)) : axis;
  const size = person.getWorldScale(new THREE.Vector3()).y;

  return {
    trunk(t: number, facing: number, lead: Lead, share: number) {
      forward.set(Math.sin(facing), 0, Math.cos(facing));
      right.crossVectors(UP, forward);
      toWorld(forward);
      toWorld(right);
      toWorld(up.copy(UP));
      const at = t + AHEAD;
      const rate = (of: (t: number) => number) => (of(at + WINDOW) - of(at - WINDOW)) / (2 * WINDOW);
      let pitch = 0;
      let roll = 0;
      for (const { walk } of walks) {
        const gain = rate(walk.speed);
        const veer = walk.speed(at) * rate(walk.heading);
        const off = walk.travel(at) - facing;
        pitch += gain * Math.cos(off) - veer * Math.sin(off);
        roll += gain * Math.sin(off) + veer * Math.cos(off);
      }
      const tipped = (a: number, most: number) =>
        THREE.MathUtils.clamp(Math.atan(a / G) * TRUNK_SHARE, -most, most);
      pitch = tipped(pitch, MOST_PITCH) * share;
      rotate(spine, right, pitch);
      rotate(spine, forward, -tipped(roll, MOST_ROLL) * share);
      rotate(spine, up, lead.chest * share);
      rotate(neck, right, -pitch * EYES_LEVEL);
      rotate(neck, up, (lead.head - lead.chest) * share);
    },
    hips(t: number, facing: number, share: number) {
      let shift = 0;
      for (const { walk, side } of walks) {
        if (!walk.rest.start) continue;
        const u = (t - walk.setsOff + SHIFT_BEFORE) / SHIFT_SECONDS;
        if (u > 0 && u < 1) shift += side * SHIFT * size * share * Math.sin(Math.PI * u) ** 2;
      }
      if (!shift || !legs || !correct) return;
      person.updateMatrixWorld(true);
      legs.forEach((leg, i) => toes[i]!.setFromMatrixPosition(leg.toe.matrixWorld));
      left
        .setFromMatrixPosition(legs[0].upper.matrixWorld)
        .sub(moved.setFromMatrixPosition(legs[1].upper.matrixWorld))
        .normalize();
      moved.setFromMatrixPosition(hips.matrixWorld);
      moved.addScaledVector(toWorld(right.set(Math.cos(facing), 0, -Math.sin(facing))), shift);
      hips.position.copy(hips.parent!.worldToLocal(moved));
      hips.updateWorldMatrix(false, true);
      correct.forEach((fix, i) => fix(toes[i]!, keep, left));
    },
  };
}
