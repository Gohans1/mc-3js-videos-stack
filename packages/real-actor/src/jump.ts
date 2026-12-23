import * as THREE from "three";

import { capturePose, createRigPose } from "./blend";
import { type Airborne, airborneIn, givesWayIn } from "./flight";
import { findLegs, legPoints, legSampler } from "./foot-leg";
import type { Sampler } from "./foot-plant";

const COLLAPSES = 0.3;
const LYING = 0.4;
const NOT_STANDING = 0.6;

type Jump = { air: Airborne; hips: (time: number) => number };

export function createJumpReader(
  person: THREE.Object3D,
  boneIndex: Map<THREE.Object3D, number>,
  bones: THREE.Object3D[],
) {
  const legs = findLegs(person);
  const found = new Map<string, Jump | null>();
  return (act: string, samplers: Sampler[], duration: number, drop: number): Jump | null => {
    const key = `${drop >= COLLAPSES} ${act}`;
    const known = found.get(key);
    if (known !== undefined || !legs) return known ?? null;
    const sample = legSampler(person, legs, (node) => boneIndex.get(node) ?? -1);
    const rest = capturePose(bones);
    const pose = createRigPose(bones.length);
    const root = new THREE.Vector3();
    const out = legPoints();
    const stood = sample(rest, root, 0, legPoints()).map(({ toe, ankle }) => [toe.y, ankle.y]);
    const at = (time: number) => {
      pose.pos.set(rest.pos);
      pose.quat.set(rest.quat);
      for (const { boneIndex: i, kind, interpolant } of samplers)
        (kind === "pos" ? pose.pos : pose.quat).set(interpolant.evaluate(time), i * (kind === "pos" ? 3 : 4));
      return sample(pose, root, 0, out);
    };
    const hips = (time: number) => {
      const [left, right] = at(time);
      return (left.hip.y + right.hip.y) / 2;
    };
    const feet = (time: number) =>
      Math.min(...at(time).map(({ toe, ankle }, side) => Math.min(toe.y - stood[side]![0]!, ankle.y - stood[side]![1]!)));
    const ends = hips(Math.max(0, duration - 1e-4)) / Math.max(hips(0), 1e-6);
    let air = airborneIn(feet, duration);
    if (!air && drop >= COLLAPSES && ends < LYING) air = givesWayIn(hips, duration);
    if (air && ends < NOT_STANDING) air = { ...air, floor: [air.floor[0], 0] };
    const jump = air && { air, hips };
    found.set(key, jump);
    return jump;
  };
}
