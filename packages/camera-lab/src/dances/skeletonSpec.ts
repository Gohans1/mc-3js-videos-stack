import * as THREE from "three";

export interface DanceBoneSpec {
  readonly name: string;
  readonly parent: string | null;
  readonly worldPos: readonly [number, number, number];
}

export const DNC1_MAGIC = 0x31434e44;
export const DNC1_VERSION = 1;
export const DNC1_HEADER_BYTES = 24;

export const DANCE_BONE_SPECS: readonly DanceBoneSpec[] = [
  { name: "mixamorigHips", parent: null, worldPos: [0, 0.8952, 0] },
  { name: "mixamorigSpine", parent: "mixamorigHips", worldPos: [0, 1.0154, -0.0016] },
  { name: "mixamorigSpine1", parent: "mixamorigSpine", worldPos: [0, 1.1685, -0.0086] },
  { name: "mixamorigSpine2", parent: "mixamorigSpine1", worldPos: [0, 1.3212, -0.0197] },
  { name: "mixamorigNeck", parent: "mixamorigSpine2", worldPos: [0, 1.5208, -0.0122] },
  { name: "mixamorigHead", parent: "mixamorigNeck", worldPos: [0, 1.5871, 0.0081] },
  { name: "mixamorigLeftUpLeg", parent: "mixamorigHips", worldPos: [0.0884, 0.8952, 0] },
  { name: "mixamorigRightUpLeg", parent: "mixamorigHips", worldPos: [-0.0884, 0.8952, 0] },
  { name: "mixamorigLeftLeg", parent: "mixamorigLeftUpLeg", worldPos: [0.1095, 0.497, 0.0163] },
  { name: "mixamorigRightLeg", parent: "mixamorigRightUpLeg", worldPos: [-0.1095, 0.497, 0.0163] },
  { name: "mixamorigLeftFoot", parent: "mixamorigLeftLeg", worldPos: [0.117, 0.1016, -0.0145] },
  { name: "mixamorigRightFoot", parent: "mixamorigRightLeg", worldPos: [-0.117, 0.1016, -0.0145] },
  { name: "mixamorigLeftToeBase", parent: "mixamorigLeftFoot", worldPos: [0.1511, 0.0024, 0.1193] },
  { name: "mixamorigRightToeBase", parent: "mixamorigRightFoot", worldPos: [-0.1511, 0.0024, 0.1193] },
  { name: "mixamorigLeftShoulder", parent: "mixamorigSpine2", worldPos: [0.0728, 1.4594, -0.0236] },
  { name: "mixamorigRightShoulder", parent: "mixamorigSpine2", worldPos: [-0.0728, 1.4594, -0.0236] },
  { name: "mixamorigLeftArm", parent: "mixamorigLeftShoulder", worldPos: [0.2104, 1.4281, -0.0254] },
  { name: "mixamorigRightArm", parent: "mixamorigRightShoulder", worldPos: [-0.2104, 1.4281, -0.0254] },
  { name: "mixamorigLeftForeArm", parent: "mixamorigLeftArm", worldPos: [0.4161, 1.2299, -0.0192] },
  { name: "mixamorigRightForeArm", parent: "mixamorigRightArm", worldPos: [-0.4161, 1.2299, -0.0192] },
  { name: "mixamorigLeftHand", parent: "mixamorigLeftForeArm", worldPos: [0.5876, 1.0456, 0.0809] },
  { name: "mixamorigRightHand", parent: "mixamorigRightForeArm", worldPos: [-0.5876, 1.0456, 0.0809] },
  { name: "mixamorigLeftHandMiddle1", parent: "mixamorigLeftHand", worldPos: [0.6464, 0.9765, 0.1112] },
  { name: "mixamorigRightHandMiddle1", parent: "mixamorigRightHand", worldPos: [-0.6464, 0.9765, 0.1112] },
  { name: "mixamorigLeftHandMiddle2", parent: "mixamorigLeftHandMiddle1", worldPos: [0.6602, 0.9425, 0.121] },
  { name: "mixamorigRightHandMiddle2", parent: "mixamorigRightHandMiddle1", worldPos: [-0.6602, 0.9425, 0.121] },
  { name: "mixamorigLeftHandMiddle3", parent: "mixamorigLeftHandMiddle2", worldPos: [0.6668, 0.9158, 0.1284] },
  { name: "mixamorigRightHandMiddle3", parent: "mixamorigRightHandMiddle2", worldPos: [-0.6668, 0.9158, 0.1284] },
  { name: "mixamorigLeftHandIndex1", parent: "mixamorigLeftHand", worldPos: [0.6381, 0.9812, 0.1331] },
  { name: "mixamorigRightHandIndex1", parent: "mixamorigRightHand", worldPos: [-0.6381, 0.9812, 0.1331] },
  { name: "mixamorigLeftHandIndex2", parent: "mixamorigLeftHandIndex1", worldPos: [0.6513, 0.9544, 0.1424] },
  { name: "mixamorigRightHandIndex2", parent: "mixamorigRightHandIndex1", worldPos: [-0.6513, 0.9544, 0.1424] },
  { name: "mixamorigLeftHandIndex3", parent: "mixamorigLeftHandIndex2", worldPos: [0.6575, 0.9323, 0.1485] },
  { name: "mixamorigRightHandIndex3", parent: "mixamorigRightHandIndex2", worldPos: [-0.6575, 0.9323, 0.1485] },
  { name: "mixamorigLeftHandRing1", parent: "mixamorigLeftHand", worldPos: [0.647, 0.9746, 0.0886] },
  { name: "mixamorigRightHandRing1", parent: "mixamorigRightHand", worldPos: [-0.647, 0.9746, 0.0886] },
  { name: "mixamorigLeftHandRing2", parent: "mixamorigLeftHandRing1", worldPos: [0.6566, 0.9436, 0.0977] },
  { name: "mixamorigRightHandRing2", parent: "mixamorigRightHandRing1", worldPos: [-0.6566, 0.9436, 0.0977] },
  { name: "mixamorigLeftHandRing3", parent: "mixamorigLeftHandRing2", worldPos: [0.6611, 0.9205, 0.1043] },
  { name: "mixamorigRightHandRing3", parent: "mixamorigRightHandRing2", worldPos: [-0.6611, 0.9205, 0.1043] },
  { name: "mixamorigLeftHandPinky1", parent: "mixamorigLeftHand", worldPos: [0.6395, 0.9727, 0.0684] },
  { name: "mixamorigRightHandPinky1", parent: "mixamorigRightHand", worldPos: [-0.6395, 0.9727, 0.0684] },
  { name: "mixamorigLeftHandPinky2", parent: "mixamorigLeftHandPinky1", worldPos: [0.6428, 0.9446, 0.0754] },
  { name: "mixamorigRightHandPinky2", parent: "mixamorigRightHandPinky1", worldPos: [-0.6428, 0.9446, 0.0754] },
  { name: "mixamorigLeftHandPinky3", parent: "mixamorigLeftHandPinky2", worldPos: [0.6439, 0.9298, 0.0792] },
  { name: "mixamorigRightHandPinky3", parent: "mixamorigRightHandPinky2", worldPos: [-0.6439, 0.9298, 0.0792] },
  { name: "mixamorigLeftHandThumb1", parent: "mixamorigLeftHand", worldPos: [0.5886, 1.0267, 0.1186] },
  { name: "mixamorigRightHandThumb1", parent: "mixamorigRightHand", worldPos: [-0.5886, 1.0267, 0.1186] },
  { name: "mixamorigLeftHandThumb2", parent: "mixamorigLeftHandThumb1", worldPos: [0.587, 1.0058, 0.1375] },
  { name: "mixamorigRightHandThumb2", parent: "mixamorigRightHandThumb1", worldPos: [-0.587, 1.0058, 0.1375] },
  { name: "mixamorigLeftHandThumb3", parent: "mixamorigLeftHandThumb2", worldPos: [0.5886, 0.9792, 0.1533] },
  { name: "mixamorigRightHandThumb3", parent: "mixamorigRightHandThumb2", worldPos: [-0.5886, 0.9792, 0.1533] },
] as const;

export const DANCE_BONE_NAMES: readonly string[] = DANCE_BONE_SPECS.map((b) => b.name);

export const DANCE_BONE_SPEC_BY_NAME: Readonly<Record<string, DanceBoneSpec>> = Object.fromEntries(
  DANCE_BONE_SPECS.map((b) => [b.name, b]),
);

export interface DanceSkeletonRig {
  root: THREE.Group;
  hips: THREE.Bone;
  bones: Map<string, THREE.Bone>;
}

export function createDanceSkeleton(): DanceSkeletonRig {
  const root = new THREE.Group();
  root.name = "DanceMannequinRoot";

  const bones = new Map<string, THREE.Bone>();
  const worldPosMap = new Map<string, readonly [number, number, number]>();

  for (const spec of DANCE_BONE_SPECS) {
    const bone = new THREE.Bone();
    bone.name = spec.name;
    bones.set(spec.name, bone);
    worldPosMap.set(spec.name, spec.worldPos);

    if (spec.parent === null) {
      bone.position.set(spec.worldPos[0], spec.worldPos[1], spec.worldPos[2]);
      root.add(bone);
    } else {
      const parentBone = bones.get(spec.parent);
      const parentPos = worldPosMap.get(spec.parent);
      if (!parentBone || !parentPos) {
        throw new Error(`Missing parent bone "${spec.parent}" for "${spec.name}"`);
      }
      bone.position.set(
        spec.worldPos[0] - parentPos[0],
        spec.worldPos[1] - parentPos[1],
        spec.worldPos[2] - parentPos[2],
      );
      parentBone.add(bone);
    }
  }

  root.updateMatrixWorld(true);
  const hips = bones.get("mixamorigHips");
  if (!hips) {
    throw new Error("Missing mixamorigHips bone");
  }
  return { root, hips, bones };
}
