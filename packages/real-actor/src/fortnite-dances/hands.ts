import * as THREE from "three";

import {
  FINGER_NAMES,
  type FingerName,
  type FingerRig,
  type HandPose,
  type HandTimeline,
} from "./types";

export { FINGER_NAMES, type FingerName, type FingerRig, type HandPose, type HandTimeline };

export const FINGER_RE = /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]$/;

const _rootInvQ = new THREE.Quaternion();
const _dq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();

export function relativeQuat(
  root: THREE.Object3D,
  o: THREE.Object3D,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  root.getWorldQuaternion(_rootInvQ).invert();
  return o.getWorldQuaternion(out).premultiply(_rootInvQ);
}

export function relativePos(
  root: THREE.Object3D,
  o: THREE.Object3D,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  return root.worldToLocal(o.getWorldPosition(out));
}

export const HAND_POSES = {
  OPEN: { index: 0.03, middle: 0.03, ring: 0.05, pinky: 0.06, thumb: 0.06, wristRelax: 0.55 },
  LOOSE: { index: 0.16, middle: 0.18, ring: 0.22, pinky: 0.26, thumb: 0.14, wristRelax: 0.58 },
  JAZZ: { index: 0.12, middle: 0.14, ring: 0.18, pinky: 0.22, thumb: 0.1, wristRelax: 0.45 },
  FIST: { index: 0.94, middle: 0.98, ring: 1.0, pinky: 1.0, thumb: 0.72, wristRelax: 0.85 },
  POINT: { index: 0.0, middle: 0.94, ring: 0.96, pinky: 0.96, thumb: -0.14, wristRelax: 0.74 },
  TUCK: { index: 0.62, middle: 0.68, ring: 0.74, pinky: 0.78, thumb: 0.48, wristRelax: 0.85 },
  L_SIGN: { index: 0.0, middle: 0.96, ring: 0.98, pinky: 0.98, thumb: -0.25, wristRelax: 0.65 },
  GOGGLES: { index: 0.68, middle: 0.12, ring: 0.16, pinky: 0.2, thumb: 0.58, wristRelax: 0.5 },
  OK: { index: 0.72, middle: 0.1, ring: 0.14, pinky: 0.18, thumb: 0.62, wristRelax: 0.55 },
  GUNS: { index: 0.0, middle: 0.04, ring: 0.96, pinky: 0.98, thumb: -0.22, wristRelax: 0.7 },
  WAVE: { index: 0.02, middle: 0.02, ring: 0.04, pinky: 0.05, thumb: -0.1, wristRelax: 0.4 },
  PEACE: { index: 0.0, middle: 0.02, ring: 0.96, pinky: 0.98, thumb: 0.65, wristRelax: 0.6 },
  SNAP: { index: 0.25, middle: 0.82, ring: 0.9, pinky: 0.92, thumb: 0.65, wristRelax: 0.6 },
  RELAXED_CLAP: {
    index: 0.01,
    middle: 0.01,
    ring: 0.02,
    pinky: 0.03,
    thumb: 0.04,
    wristRelax: 0.6,
  },
} as const satisfies Record<string, HandPose>;

export type HandPoseName = keyof typeof HAND_POSES;

export function constHandTimeline(pose: HandPose): HandTimeline {
  return [[0, pose]];
}

export function buildFingerRig(person: THREE.Object3D, side: "Left" | "Right"): FingerRig | null {
  const hand = person.getObjectByName(`mixamorig${side}Hand`);
  const i1 = person.getObjectByName(`mixamorig${side}HandIndex1`);
  const i2 = person.getObjectByName(`mixamorig${side}HandIndex2`);
  const m1 = person.getObjectByName(`mixamorig${side}HandMiddle1`);
  const m2 = person.getObjectByName(`mixamorig${side}HandMiddle2`);
  const p1 = person.getObjectByName(`mixamorig${side}HandPinky1`);
  if (!hand || !i1 || !m1 || !m2 || !p1) return null;

  const sign = side === "Left" ? 1 : -1;
  const across = relativePos(person, p1).sub(relativePos(person, i1)).normalize();
  const fingerFwdPerson = relativePos(person, m2).sub(relativePos(person, m1)).normalize();
  const palmFwdPerson = relativePos(person, m1).sub(relativePos(person, hand)).normalize();
  const fingerAxisPerson = across.clone().multiplyScalar(sign);
  const palmInwardPerson = new THREE.Vector3()
    .crossVectors(fingerAxisPerson, fingerFwdPerson)
    .normalize();

  const handWorldInv = relativeQuat(person, hand).invert();
  const palmNormalLocal = palmInwardPerson.clone().applyQuaternion(handWorldInv).normalize();
  const fingerFwdLocal = palmFwdPerson.clone().applyQuaternion(handWorldInv).normalize();

  const t1 = person.getObjectByName(`mixamorig${side}HandThumb1`);
  const t2 = person.getObjectByName(`mixamorig${side}HandThumb2`);
  const thumbAxisPerson =
    t1 && t2
      ? new THREE.Vector3()
          .crossVectors(
            relativePos(person, t2).sub(relativePos(person, t1)).normalize(),
            relativePos(person, i2 ?? m1).sub(relativePos(person, t1)).normalize(),
          )
          .normalize()
      : fingerAxisPerson.clone();

  const bones = {} as Record<FingerName, (THREE.Object3D | null)[]>;
  const restQuats = {} as Record<FingerName, THREE.Quaternion[]>;
  const curlAxes = {} as Record<FingerName, THREE.Vector3[]>;

  for (const fName of FINGER_NAMES) {
    bones[fName] = [];
    restQuats[fName] = [];
    curlAxes[fName] = [];
    const personAxis = fName === "Thumb" ? thumbAxisPerson : fingerAxisPerson;
    for (let seg = 1; seg <= 3; seg++) {
      const b = person.getObjectByName(`mixamorig${side}Hand${fName}${seg}`);
      bones[fName].push(b ?? null);
      if (b) {
        restQuats[fName].push(b.quaternion.clone());
        const boneWorldInv = relativeQuat(person, b).invert();
        curlAxes[fName].push(personAxis.clone().applyQuaternion(boneWorldInv).normalize());
      } else {
        restQuats[fName].push(new THREE.Quaternion());
        curlAxes[fName].push(new THREE.Vector3(1, 0, 0));
      }
    }
  }

  return { hand, bones, restQuats, curlAxes, palmNormalLocal, fingerFwdLocal };
}

export function lerpHandPose(a: HandPose, b: HandPose, k: number): HandPose {
  const m = (x: number, y: number) => x + (y - x) * k;
  return {
    index: m(a.index, b.index),
    middle: m(a.middle, b.middle),
    ring: m(a.ring, b.ring),
    pinky: m(a.pinky, b.pinky),
    thumb: m(a.thumb, b.thumb),
    wristRelax: m(a.wristRelax, b.wristRelax),
  };
}

export function sampleHandPose(keys: HandTimeline, t: number): HandPose {
  if (keys.length === 0) return HAND_POSES.LOOSE;
  if (t <= keys[0]![0]) return keys[0]![1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i]!;
    const [t1, p1] = keys[i + 1]!;
    if (t <= t1) {
      const u = THREE.MathUtils.smoothstep(t, t0, t1);
      return lerpHandPose(p0, p1, u);
    }
  }
  return keys[keys.length - 1]![1];
}

export function applyHandPose(
  rig: FingerRig | null,
  pose: HandPose,
  restHandLocalQ: THREE.Quaternion,
) {
  if (!rig) return;
  rig.hand.quaternion.slerp(restHandLocalQ, pose.wristRelax);

  const curls: Record<FingerName, [number, number, number]> = {
    Index: [pose.index * 1.32, pose.index * 1.52, pose.index * 1.15],
    Middle: [pose.middle * 1.35, pose.middle * 1.55, pose.middle * 1.15],
    Ring: [pose.ring * 1.35, pose.ring * 1.55, pose.ring * 1.15],
    Pinky: [pose.pinky * 1.3, pose.pinky * 1.48, pose.pinky * 1.1],
    Thumb: [pose.thumb * 0.62, pose.thumb * 0.95, pose.thumb * 0.78],
  };

  for (const fName of FINGER_NAMES) {
    const segAngles = curls[fName];
    for (let s = 0; s < 3; s++) {
      const b = rig.bones[fName][s];
      if (!b) continue;
      _dq.setFromAxisAngle(rig.curlAxes[fName][s]!, segAngles[s]!);
      b.quaternion.copy(rig.restQuats[fName][s]!).multiply(_dq);
    }
  }
}

export function alignClapPalms(
  person: THREE.Object3D,
  rigL: FingerRig | null,
  rigR: FingerRig | null,
  torsoLeft: THREE.Vector3,
  torsoUp: THREE.Vector3,
  torsoFwd: THREE.Vector3,
  weight: number,
) {
  if (weight <= 0.01) return;
  const fingerAim = torsoFwd
    .clone()
    .multiplyScalar(0.55)
    .addScaledVector(torsoUp, 0.84)
    .normalize();

  for (const [rig, wantPalm] of [
    [rigL, torsoLeft.clone().negate()],
    [rigR, torsoLeft.clone()],
  ] as const) {
    if (!rig) continue;
    person.updateMatrixWorld(true);
    const curWorld = relativeQuat(person, rig.hand);

    const tPalm = wantPalm.clone().normalize();
    const tFwd = fingerAim
      .clone()
      .addScaledVector(tPalm, -fingerAim.dot(tPalm))
      .normalize();
    const tCross = new THREE.Vector3().crossVectors(tPalm, tFwd).normalize();

    const lPalm = rig.palmNormalLocal.clone().normalize();
    const lFwd = rig.fingerFwdLocal
      .clone()
      .addScaledVector(lPalm, -rig.fingerFwdLocal.dot(lPalm))
      .normalize();
    const lCross = new THREE.Vector3().crossVectors(lPalm, lFwd).normalize();

    const mTarget = new THREE.Matrix4().makeBasis(tPalm, tFwd, tCross);
    const mLocal = new THREE.Matrix4().makeBasis(lPalm, lFwd, lCross);
    const mRot = mTarget.multiply(mLocal.transpose());
    const targetWorld = new THREE.Quaternion().setFromRotationMatrix(mRot);

    const blendedWorld = curWorld.clone().slerp(targetWorld, weight);
    if (rig.hand.parent) {
      rig.hand.parent.updateWorldMatrix(true, false);
      relativeQuat(person, rig.hand.parent, _pq);
      rig.hand.quaternion.copy(_pq.invert().multiply(blendedWorld));
    } else {
      rig.hand.quaternion.copy(blendedWorld);
    }
  }
}
