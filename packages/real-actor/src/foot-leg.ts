import * as THREE from "three";

import type { RigPose } from "./blend";

const SIDES = ["Left", "Right"] as const;
const SOFT_REACH = 0.97;
const HYPEREXTENDED = 0.5;

export interface LegPoints {
  hip: THREE.Vector3;
  knee: THREE.Vector3;
  ankle: THREE.Vector3;
  toe: THREE.Vector3;
}

const points = (): LegPoints => ({
  hip: new THREE.Vector3(),
  knee: new THREE.Vector3(),
  ankle: new THREE.Vector3(),
  toe: new THREE.Vector3(),
});

export interface LegBones {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  foot: THREE.Object3D;
  toe: THREE.Object3D;
  chain: THREE.Object3D[];
}

export function findLegs(person: THREE.Object3D): [LegBones, LegBones] | null {
  const legs = SIDES.map((side) => {
    const [upper, lower, foot, toe] = ["UpLeg", "Leg", "Foot", "ToeBase"].map((part) =>
      person.getObjectByName(`mixamorig${side}${part}`),
    );
    if (!upper || !lower || !foot || !toe) return null;
    const chain: THREE.Object3D[] = [];
    for (let node: THREE.Object3D | null = toe; node && node !== person; node = node.parent)
      chain.unshift(node);
    return { upper, lower, foot, toe, chain };
  });
  return legs[0] && legs[1] ? [legs[0], legs[1]] : null;
}

export function legSampler(
  person: THREE.Object3D,
  legs: [LegBones, LegBones],
  indexOf: (node: THREE.Object3D) => number,
) {
  const nodes = legs.map((leg) =>
    leg.chain.map((node) => ({
      node,
      index: indexOf(node),
      rest: new THREE.Matrix4().compose(node.position, node.quaternion, node.scale),
    })),
  );
  const root = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  return (
    pose: RigPose,
    position: THREE.Vector3,
    yaw: number,
    out: [LegPoints, LegPoints],
  ): [LegPoints, LegPoints] => {
    euler.set(person.rotation.x, yaw, person.rotation.z, person.rotation.order);
    root.compose(position, q.setFromEuler(euler), person.scale);
    for (let side = 0; side < 2; side++) {
      const leg = legs[side]!;
      const to = out[side]!;
      world.copy(root);
      for (const { node, index, rest } of nodes[side]!) {
        if (index < 0) world.multiply(rest);
        else
          world.multiply(
            local.compose(
              p.fromArray(pose.pos, index * 3),
              q.fromArray(pose.quat, index * 4),
              node.scale,
            ),
          );
        if (node === leg.upper) to.hip.setFromMatrixPosition(world);
        else if (node === leg.lower) to.knee.setFromMatrixPosition(world);
        else if (node === leg.foot) to.ankle.setFromMatrixPosition(world);
        else if (node === leg.toe) to.toe.setFromMatrixPosition(world);
      }
    }
    return out;
  };
}

export const legPoints = (): [LegPoints, LegPoints] => [points(), points()];

export function legCorrector(leg: LegBones) {
  const at = points();
  const goal = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const side = new THREE.Vector3();
  const thigh = new THREE.Vector3();
  const shin = new THREE.Vector3();
  const reach = new THREE.Vector3();
  const footQ = new THREE.Quaternion();
  const bend = new THREE.Quaternion();
  const swing = new THREE.Quaternion();
  const kneeQ = new THREE.Quaternion();
  const thighQ = new THREE.Quaternion();
  const parentQ = new THREE.Quaternion();
  const setWorld = (bone: THREE.Object3D, world: THREE.Quaternion) => {
    bone.parent!.getWorldQuaternion(parentQ);
    bone.quaternion.copy(parentQ.invert().multiply(world)).normalize();
    bone.updateWorldMatrix(false, true);
  };
  return (toe: THREE.Vector3, turn: THREE.Quaternion, left: THREE.Vector3) => {
    at.hip.setFromMatrixPosition(leg.upper.matrixWorld);
    at.knee.setFromMatrixPosition(leg.lower.matrixWorld);
    at.ankle.setFromMatrixPosition(leg.foot.matrixWorld);
    at.toe.setFromMatrixPosition(leg.toe.matrixWorld);
    leg.foot.getWorldQuaternion(footQ);
    goal.subVectors(at.toe, at.ankle).applyQuaternion(turn).negate().add(toe);
    const a = at.hip.distanceTo(at.knee);
    const b = at.knee.distanceTo(at.ankle);
    if (a < 1e-6 || b < 1e-6) return;
    const straight = (a + b) * 0.9995;
    const limit = Math.max(at.hip.distanceTo(at.ankle), (a + b) * SOFT_REACH);
    reach.subVectors(goal, at.hip);
    let length = reach.length();
    if (length > limit)
      length =
        limit >= straight
          ? limit
          : limit + (straight - limit) * (1 - Math.exp(-(length - limit) / (straight - limit)));
    length = Math.max(length, Math.abs(a - b) + 1e-4);
    reach.setLength(length);

    thigh.subVectors(at.knee, at.hip).divideScalar(a);
    shin.subVectors(at.ankle, at.knee).divideScalar(b);
    side.copy(left).addScaledVector(thigh, -left.dot(thigh)).normalize();
    axis.crossVectors(thigh, shin);
    let now = thigh.angleTo(shin);
    if (now < HYPEREXTENDED && axis.dot(side) < 0) {
      axis.negate();
      now = -now;
    }
    axis.addScaledVector(side, 0.05).normalize();
    const cos = THREE.MathUtils.clamp((length * length - a * a - b * b) / (2 * a * b), -1, 1);
    bend.setFromAxisAngle(axis, Math.acos(cos) - now);
    shin.applyQuaternion(bend);
    goal.copy(thigh).multiplyScalar(a).addScaledVector(shin, b).normalize();
    swing.setFromUnitVectors(goal, reach.normalize());

    leg.lower.getWorldQuaternion(kneeQ).premultiply(bend).premultiply(swing);
    setWorld(leg.upper, leg.upper.getWorldQuaternion(thighQ).premultiply(swing));
    setWorld(leg.lower, kneeQ);
    setWorld(leg.foot, footQ.premultiply(turn));
  };
}
