// @ts-nocheck
import { auditArmAnatomy } from "real-actor/ik";
import * as THREE from "three";

import { ARM } from "../checks/pops.mjs";

const UNJUDGED = {
  elbowMinDeg: -Infinity,
  armRaiseMaxDeg: Infinity,
  upperArmTwistMaxDeg: Infinity,
  wristRollMaxDeg: Infinity,
};

export const armSampler = (frameMetres, inView) => {
  const chains = new WeakMap();
  const points = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const chainsOf = (root) => {
    if (!chains.has(root))
      chains.set(
        root,
        ["Left", "Right"].flatMap((side) => {
          const bones = ["Arm", "ForeArm", "Hand"].map((joint) =>
            root.getObjectByName(`mixamorig${side}${joint}`),
          );
          return bones.every(Boolean) ? [{ side, bones }] : [];
        }),
      );
    return chains.get(root);
  };
  const large = ({ bones }) => {
    const [upper, fore, hand] = bones.map((bone, k) => bone.getWorldPosition(points[k]));
    const length = upper.distanceTo(fore) + fore.distanceTo(hand);
    return (inView(fore) || inView(hand)) && length / frameMetres(fore) >= ARM.share;
  };
  return (root) => {
    const sides = chainsOf(root)
      .filter(large)
      .map((chain) => chain.side);
    if (!sides.length) return [];
    return auditArmAnatomy(root, {
      sides,
      checkSkin: false,
      limits: { ...UNJUDGED, ...ARM.limits },
    }).violations;
  };
};
