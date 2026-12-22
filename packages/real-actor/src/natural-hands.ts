import * as THREE from "three";

import { bindPose } from "./natural-bind";

export const RELAXED_HAND_CLIPS: ReadonlySet<string> = new Set([
  "Idle_Loop",
  "Idle_Talking_Loop",
  "Walk_Loop",
  "Walk_Formal_Loop",
  "Jog_Fwd_Loop",
  "Sprint_Loop",
  "Sitting_Enter",
  "Sitting_Exit",
  "Sitting_Idle_Loop",
  "Sitting_Talking_Loop",
  "Interact",
  "Dance_Loop",
  "Jump_Start",
  "Jump_Loop",
  "Jump_Land",
]);

const FINGERS = ["Index", "Middle", "Ring", "Pinky"] as const;
const KNUCKLE = [16, 21, 25, 29];
const MIDDLE_JOINT = [22, 27, 31, 34];
const TIP_ADD = [8, 10, 12, 12];
const THUMB_ADD = [0, 5, 8];
const THUMB_OPEN = THREE.MathUtils.degToRad(12);
const UNEVEN = 0.1;

const flex = (before: THREE.Vector3, after: THREE.Vector3, axis: THREE.Vector3) => {
  const u = before.clone().addScaledVector(axis, -before.dot(axis));
  const v = after.clone().addScaledVector(axis, -after.dot(axis));
  return Math.atan2(axis.dot(u.clone().cross(v)), u.dot(v));
};

const holds = (o: THREE.Object3D): boolean =>
  o.visible && ("isMesh" in o || o.children.some(holds));

export function relaxedHands(person: THREE.Object3D, seed: number) {
  const bind = bindPose(person);
  const hands = (["Left", "Right"] as const).flatMap((side, s) => {
    const find = (part: string) => person.getObjectByName(`mixamorig${side}Hand${part}`);
    const hand = find("");
    if (!hand) return [];
    const chains = [...FINGERS, "Thumb" as const].map((finger) => {
      const bones = [1, 2, 3].flatMap((k) => find(`${finger}${k}`) ?? []);
      const world = new THREE.Matrix4();
      const joints = bones.map((bone) => {
        const { position, quaternion } = bind.local(bone);
        world.multiply(new THREE.Matrix4().compose(position, quaternion, bone.scale));
        return {
          bone,
          local: quaternion,
          at: new THREE.Vector3().setFromMatrixPosition(world),
          turn: new THREE.Quaternion().setFromRotationMatrix(world),
        };
      });
      return joints.length === 3 ? joints : null;
    });
    const [index, middle, , pinky] = chains;
    if (!index || !middle || !pinky) return [];
    const along = middle[0]!.at.clone().normalize();
    const across = index[0]!.at.clone().sub(pinky[0]!.at);
    across.addScaledVector(along, -across.dot(along)).normalize();
    const palm = along.clone().cross(across).multiplyScalar(s ? -1 : 1);
    const lean = 1 + UNEVEN * (2 * ((seed * (s ? 7.31 : 3.17)) % 1) - 1);

    const posed = chains.flatMap((joints, f) => {
      if (!joints) return [];
      const thumb = f === FINGERS.length;
      const axis = joints[1]!.at.clone().sub(joints[0]!.at).cross(palm).normalize();
      const first = joints[1]!.at.clone().sub(joints[0]!.at);
      const second = joints[2]!.at.clone().sub(joints[1]!.at);
      const target = (degrees: number) => THREE.MathUtils.degToRad(degrees * lean);
      const extra = thumb
        ? THUMB_ADD.map(target)
        : [
            target(KNUCKLE[f]!) - flex(joints[0]!.at, first, axis),
            target(MIDDLE_JOINT[f]!) - flex(first, second, axis),
            target(TIP_ADD[f]!),
          ];
      const toIndex = index[1]!.at.clone().sub(index[0]!.at);
      const beside = first.clone().add(second);
      const spread = thumb ? Math.max(0, beside.angleTo(toIndex) - THUMB_OPEN) : 0;
      const inward = beside.cross(toIndex).normalize();
      return joints.map(({ bone, local, turn }, k) => {
        const toBone = turn.clone().invert();
        const relaxed = local.clone();
        if (k === 0)
          relaxed.multiply(
            new THREE.Quaternion().setFromAxisAngle(inward.clone().applyQuaternion(toBone), spread),
          );
        relaxed.multiply(
          new THREE.Quaternion().setFromAxisAngle(axis.clone().applyQuaternion(toBone), extra[k]!),
        );
        return { bone, relaxed };
      });
    });
    return [{ hand, posed }];
  });

  return {
    bones: hands.flatMap(({ posed }) => posed.map((p) => p.bone)),
    apply(weight: number) {
      if (weight <= 0) return;
      for (const { hand, posed } of hands) {
        if (hand.children.some(holds)) continue;
        for (const { bone, relaxed } of posed) bone.quaternion.slerp(relaxed, weight);
      }
    },
  };
}
