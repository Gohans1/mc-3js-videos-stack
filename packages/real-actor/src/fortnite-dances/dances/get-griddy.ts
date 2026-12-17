import * as THREE from "three";

import { HAND_POSES, relativePos, relativeQuat } from "../hands";
import { computeTorsoFrame, rotateJointToward, windowWeight } from "../solvers";
import type {
  AntiClipContext,
  ChoreographyPolishContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandPose,
  HandTimeline,
} from "../types";
import { GET_GRIDDY_DATA } from "./get-griddy-data";

export const GET_GRIDDY_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Get Griddy",
  source: "Epic Games Fortnite Rip (LeomarieMMD VMD -> BVH)",
  author: "Epic Games / LeomarieMMD",
  url: "https://www.youtube.com/watch?v=QYRNYJ6yMrk",
  license:
    "Fortnite / Epic Games game-rip reference (non-commercial reference only; credit EpicGames & LeomarieMMD)",
} as const;

const GRIDDY_SWING: HandPose = {
  index: 0.2,
  middle: 0.24,
  ring: 0.28,
  pinky: 0.32,
  thumb: 0.18,
  wristRelax: 0.42,
};

const GRIDDY_GOGGLES: HandPose = {
  ...HAND_POSES.GOGGLES,
  index: 0.64,
  middle: 0.08,
  ring: 0.1,
  pinky: 0.12,
  thumb: 0.54,
  wristRelax: 0.06,
};

const GRIDDY_OK: HandPose = {
  ...HAND_POSES.OK,
  index: 0.68,
  middle: 0.06,
  ring: 0.08,
  pinky: 0.1,
  thumb: 0.58,
  wristRelax: 0.06,
};

const GET_GRIDDY_HAND_TIMELINE: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.28, GRIDDY_SWING],
  [0.75, HAND_POSES.LOOSE],
  [1.12, GRIDDY_SWING],
  [1.55, HAND_POSES.LOOSE],
  [1.92, GRIDDY_SWING],
  [2.32, HAND_POSES.LOOSE],
  [2.68, GRIDDY_SWING],
  [2.96, HAND_POSES.LOOSE],
  [3.16, GRIDDY_GOGGLES],
  [3.32, GRIDDY_OK],
  [3.64, GRIDDY_OK],
  [3.8, GRIDDY_GOGGLES],
  [3.98, HAND_POSES.LOOSE],
  [4.18, GRIDDY_SWING],
  [4.58, HAND_POSES.LOOSE],
  [4.95, GRIDDY_SWING],
  [5.28, HAND_POSES.LOOSE],
  [5.68, GRIDDY_SWING],
  [6.067, HAND_POSES.LOOSE],
];

export const GET_GRIDDY_HAND_TIMELINE_L: HandTimeline = GET_GRIDDY_HAND_TIMELINE;

export const GET_GRIDDY_HAND_TIMELINE_R: HandTimeline = GET_GRIDDY_HAND_TIMELINE;

interface GriddyRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
  bindHandL: THREE.Quaternion;
  bindHandR: THREE.Quaternion;
}

const griddyRigCache = new WeakMap<THREE.Object3D, GriddyRigCache>();
const _mInv = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _vPos = new THREE.Vector3();
const _vScl = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qTwistInv = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qClamped = new THREE.Quaternion();
const _qForeRoll = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _foreAxis = new THREE.Vector3();
const _segD1 = new THREE.Vector3();
const _segD2 = new THREE.Vector3();
const _segR = new THREE.Vector3();

function extractBindLocalQuat(root: THREE.Object3D, boneName: string): THREE.Quaternion {
  const out = new THREE.Quaternion();
  let found = false;
  root.traverse((o) => {
    if (found || !(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const skel = (o as THREE.SkinnedMesh).skeleton;
    if (!skel || skel.boneInverses.length !== skel.bones.length) return;
    const idx = skel.bones.findIndex((b) => b.name === boneName);
    if (idx < 0) return;
    const bone = skel.bones[idx]!;
    const parentIdx = bone.parent ? skel.bones.indexOf(bone.parent as THREE.Bone) : -1;
    _mInv.copy(skel.boneInverses[idx]!).invert();
    if (parentIdx >= 0) _mLocal.multiplyMatrices(skel.boneInverses[parentIdx]!, _mInv);
    else _mLocal.copy(_mInv);
    _mLocal.decompose(_vPos, out, _vScl);
    found = true;
  });
  return out;
}

function getGriddyRigCache(person: THREE.Object3D): GriddyRigCache {
  let cached = griddyRigCache.get(person);
  if (!cached) {
    cached = {
      bindArmL: extractBindLocalQuat(person, "mixamorigLeftArm"),
      bindArmR: extractBindLocalQuat(person, "mixamorigRightArm"),
      bindHandL: extractBindLocalQuat(person, "mixamorigLeftHand"),
      bindHandR: extractBindLocalQuat(person, "mixamorigRightHand"),
    };
    griddyRigCache.set(person, cached);
  }
  return cached;
}

function clampHumerusAxialTwist(
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D | null,
  bindLocalQuat: THREE.Quaternion,
  kneeDeg: number,
  maxDeg: number,
) {
  if (forearm.position.lengthSq() < 1e-6) return;
  _axis.copy(forearm.position).normalize();
  _qDelta.copy(bindLocalQuat).invert().multiply(arm.quaternion).normalize();
  if (_qDelta.w < 0) _qDelta.set(-_qDelta.x, -_qDelta.y, -_qDelta.z, -_qDelta.w);

  const proj = _qDelta.x * _axis.x + _qDelta.y * _axis.y + _qDelta.z * _axis.z;
  _qTwist.set(_axis.x * proj, _axis.y * proj, _axis.z * proj, _qDelta.w);
  if (_qTwist.lengthSq() < 1e-10) return;
  _qTwist.normalize();
  if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, -_qTwist.y, -_qTwist.z, -_qTwist.w);

  const sinHalf = Math.hypot(_qTwist.x, _qTwist.y, _qTwist.z);
  const absTwist = 2 * Math.atan2(sinHalf, _qTwist.w);
  const kneeRad = THREE.MathUtils.degToRad(kneeDeg);
  if (absTwist <= kneeRad) return;

  const maxRad = THREE.MathUtils.degToRad(maxDeg);
  const clampedAbs =
    kneeRad + (maxRad - kneeRad) * Math.tanh((absTwist - kneeRad) / (maxRad - kneeRad));
  const dot = _qTwist.x * _axis.x + _qTwist.y * _axis.y + _qTwist.z * _axis.z;
  const sign = dot >= 0 ? 1 : -1;

  _qTwistInv.copy(_qTwist).invert();
  _qSwing.copy(_qDelta).multiply(_qTwistInv).normalize();
  _qClamped.setFromAxisAngle(_axis, sign * clampedAbs);
  arm.quaternion.copy(bindLocalQuat).multiply(_qSwing).multiply(_qClamped).normalize();

  if (hand && hand.position.lengthSq() > 1e-6) {
    const residual = sign * (absTwist - clampedAbs) * 0.5;
    _foreAxis.copy(hand.position).normalize();
    _qForeRoll.setFromAxisAngle(_foreAxis, residual);
    forearm.quaternion.multiply(_qForeRoll).normalize();
  }
}

function signedAxialTwistRad(
  localQuat: THREE.Quaternion,
  bindLocalQuat: THREE.Quaternion,
  axisLocal: THREE.Vector3,
): number {
  _axis.copy(axisLocal).normalize();
  _qDelta.copy(bindLocalQuat).invert().multiply(localQuat).normalize();
  if (_qDelta.w < 0) _qDelta.set(-_qDelta.x, -_qDelta.y, -_qDelta.z, -_qDelta.w);
  const proj = _qDelta.x * _axis.x + _qDelta.y * _axis.y + _qDelta.z * _axis.z;
  _qTwist.set(_axis.x * proj, _axis.y * proj, _axis.z * proj, _qDelta.w);
  if (_qTwist.lengthSq() < 1e-10) return 0;
  _qTwist.normalize();
  if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, -_qTwist.y, -_qTwist.z, -_qTwist.w);
  const sinHalf = Math.hypot(_qTwist.x, _qTwist.y, _qTwist.z);
  const absAngle = 2 * Math.atan2(sinHalf, _qTwist.w);
  const sign = _qTwist.x * _axis.x + _qTwist.y * _axis.y + _qTwist.z * _axis.z >= 0 ? 1 : -1;
  return sign * absAngle;
}

function closestPointsOnSegments(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  out1: THREE.Vector3,
  out2: THREE.Vector3,
): number {
  _segD1.subVectors(q1, p1);
  _segD2.subVectors(q2, p2);
  _segR.subVectors(p1, p2);
  const a = _segD1.lengthSq();
  const e = _segD2.lengthSq();
  const f = _segD2.dot(_segR);
  let s = 0;
  let t = 0;
  if (a <= 1e-10 && e <= 1e-10) {
    out1.copy(p1);
    out2.copy(p2);
    return out1.distanceTo(out2);
  }
  if (a <= 1e-10) {
    t = THREE.MathUtils.clamp(f / e, 0, 1);
  } else {
    const c = _segD1.dot(_segR);
    if (e <= 1e-10) {
      s = THREE.MathUtils.clamp(-c / a, 0, 1);
    } else {
      const b = _segD1.dot(_segD2);
      const denom = a * e - b * b;
      s = denom !== 0 ? THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = THREE.MathUtils.clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = THREE.MathUtils.clamp((b - c) / a, 0, 1);
      }
    }
  }
  out1.copy(p1).addScaledVector(_segD1, s);
  out2.copy(p2).addScaledVector(_segD2, t);
  return out1.distanceTo(out2);
}

export function getGriddyPolish(ctx: ChoreographyPolishContext) {
  const { person, t, fingerRigL, fingerRigR, shoulderSpan } = ctx;
  const cache = getGriddyRigCache(person);

  const armL = person.getObjectByName("mixamorigLeftArm");
  const foreL = person.getObjectByName("mixamorigLeftForeArm");
  const handL = person.getObjectByName("mixamorigLeftHand") ?? null;
  const armR = person.getObjectByName("mixamorigRightArm");
  const foreR = person.getObjectByName("mixamorigRightForeArm");
  const handR = person.getObjectByName("mixamorigRightHand") ?? null;
  if (armL && foreL) clampHumerusAxialTwist(armL, foreL, handL, cache.bindArmL, 46, 66);
  if (armR && foreR) clampHumerusAxialTwist(armR, foreR, handR, cache.bindArmR, 46, 66);

  const wGoggles = windowWeight(t, 3.0, 3.96, 0.24, 0.24);
  if (wGoggles <= 0.01) return;

  person.updateMatrixWorld(true);
  const torso = computeTorsoFrame(person);
  const head = person.getObjectByName("mixamorigHead");
  const spine2 = person.getObjectByName("mixamorigSpine2");
  if (!torso || !head || !spine2) return;

  const pHead = relativePos(person, head);
  const eyeLObj = person.getObjectByName("mixamorigLeftEye") ?? person.getObjectByName("LeftEye");
  const eyeRObj = person.getObjectByName("mixamorigRightEye") ?? person.getObjectByName("RightEye");

  let pEyeL: THREE.Vector3;
  let pEyeR: THREE.Vector3;
  let faceLeft: THREE.Vector3;
  if (eyeLObj && eyeRObj) {
    pEyeL = relativePos(person, eyeLObj);
    pEyeR = relativePos(person, eyeRObj);
    faceLeft = pEyeL.clone().sub(pEyeR);
    if (faceLeft.lengthSq() < 1e-6) faceLeft.copy(torso.left);
    else faceLeft.normalize();
  } else {
    faceLeft = torso.left.clone();
    faceLeft.y *= 0.25;
    if (faceLeft.lengthSq() < 1e-6) faceLeft.set(1, 0, 0);
    else faceLeft.normalize();
    const eyeMid = pHead
      .clone()
      .add(new THREE.Vector3(0, Math.max(0.075, shoulderSpan * 0.24), 0))
      .addScaledVector(torso.fwd, Math.max(0.06, shoulderSpan * 0.17));
    const halfEyeSep = Math.max(0.031, shoulderSpan * 0.075);
    pEyeL = eyeMid.clone().addScaledVector(faceLeft, halfEyeSep);
    pEyeR = eyeMid.clone().addScaledVector(faceLeft, -halfEyeSep);
  }

  const rawUp = new THREE.Vector3(0, 1, 0);
  const faceUp = rawUp.addScaledVector(faceLeft, -rawUp.dot(faceLeft)).normalize();
  const faceFwd = new THREE.Vector3().crossVectors(faceLeft, faceUp).normalize();
  const fwdDist = Math.max(0.156, shoulderSpan * 0.37);

  const computeTargetHandWorld = (rig: NonNullable<typeof fingerRigL>, ownSign: number) => {
    const tPalm = faceLeft
      .clone()
      .multiplyScalar(-ownSign * 0.78)
      .addScaledVector(faceFwd, 0.62)
      .addScaledVector(faceUp, 0.06)
      .normalize();
    const rawHandUp = faceUp
      .clone()
      .addScaledVector(faceLeft, ownSign * 0.14)
      .addScaledVector(faceFwd, 0.12)
      .normalize();
    const tFwd = rawHandUp.clone().addScaledVector(tPalm, -rawHandUp.dot(tPalm)).normalize();
    const tCross = new THREE.Vector3().crossVectors(tPalm, tFwd).normalize();

    const lPalm = rig.palmNormalLocal.clone().normalize();
    const lFwd = rig.fingerFwdLocal
      .clone()
      .addScaledVector(lPalm, -rig.fingerFwdLocal.dot(lPalm))
      .normalize();
    const lCross = new THREE.Vector3().crossVectors(lPalm, lFwd).normalize();

    const mTarget = new THREE.Matrix4().makeBasis(tPalm, tFwd, tCross);
    const mLocal = new THREE.Matrix4().makeBasis(lPalm, lFwd, lCross);
    return new THREE.Quaternion().setFromRotationMatrix(mTarget.multiply(mLocal.transpose()));
  };

  const applyDistributedHandWorld = (
    forearm: THREE.Object3D,
    rig: NonNullable<typeof fingerRigL>,
    bindHandLocal: THREE.Quaternion,
    desiredWorld: THREE.Quaternion,
  ) => {
    person.updateMatrixWorld(true);
    const parentQ = relativeQuat(person, forearm);
    const handLocal = parentQ.clone().invert().multiply(desiredWorld).normalize();
    if (rig.hand.position.lengthSq() > 1e-6) {
      const twistRad = signedAxialTwistRad(handLocal, bindHandLocal, rig.fingerFwdLocal);
      if (Math.abs(twistRad) > 0.02) {
        _foreAxis.copy(rig.hand.position).normalize();
        const fwdInFore = rig.fingerFwdLocal.clone().applyQuaternion(handLocal).normalize();
        const axisSign = _foreAxis.dot(fwdInFore) >= 0 ? 1 : -1;
        _qForeRoll.setFromAxisAngle(_foreAxis, axisSign * twistRad * 0.8);
        forearm.quaternion.multiply(_qForeRoll).normalize();
        person.updateMatrixWorld(true);
      }
    }
    const updatedParentQ = relativeQuat(person, forearm);
    rig.hand.quaternion.copy(updatedParentQ.invert().multiply(desiredWorld)).normalize();
  };

  for (const [side, rig, pEye, bindHand] of [
    ["Left", fingerRigL, pEyeL, cache.bindHandL],
    ["Right", fingerRigR, pEyeR, cache.bindHandR],
  ] as const) {
    const ownSign = side === "Left" ? 1 : -1;
    const arm = person.getObjectByName(`mixamorig${side}Arm`);
    const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
    const hand = person.getObjectByName(`mixamorig${side}Hand`);
    const thumb3 = person.getObjectByName(`mixamorig${side}HandThumb3`);
    const index2 = person.getObjectByName(`mixamorig${side}HandIndex2`);
    if (!arm || !forearm || !hand) continue;

    person.updateMatrixWorld(true);
    const origHandWorld = relativeQuat(person, hand);
    const origRing =
      thumb3 && index2
        ? relativePos(person, thumb3).add(relativePos(person, index2)).multiplyScalar(0.5)
        : relativePos(person, hand);
    const targetHandWorld = rig ? computeTargetHandWorld(rig, ownSign) : origHandWorld;
    if (origHandWorld.dot(targetHandWorld) < 0) {
      targetHandWorld.set(
        -targetHandWorld.x,
        -targetHandWorld.y,
        -targetHandWorld.z,
        -targetHandWorld.w,
      );
    }
    const blendedHandWorld = origHandWorld.clone().slerp(targetHandWorld, 0.92 * wGoggles);

    const targetRing = pEye
      .clone()
      .addScaledVector(faceFwd, fwdDist)
      .addScaledVector(faceLeft, ownSign * 0.016)
      .addScaledVector(faceUp, 0.012);
    const goal = origRing.clone().lerp(targetRing, 0.92 * wGoggles);

    for (let pass = 0; pass < 3; pass++) {
      if (rig) applyDistributedHandWorld(forearm, rig, bindHand, blendedHandWorld);
      person.updateMatrixWorld(true);
      const pRing =
        thumb3 && index2
          ? relativePos(person, thumb3).add(relativePos(person, index2)).multiplyScalar(0.5)
          : relativePos(person, hand);
      rotateJointToward(person, arm, pRing, goal, 0.68);
      person.updateMatrixWorld(true);
      const pRing2 =
        thumb3 && index2
          ? relativePos(person, thumb3).add(relativePos(person, index2)).multiplyScalar(0.5)
          : relativePos(person, hand);
      rotateJointToward(person, forearm, pRing2, goal, 0.85);
    }
    if (rig) applyDistributedHandWorld(forearm, rig, bindHand, blendedHandWorld);
  }
}

const HEAD_PROBE_SUFFIXES = [
  "HandIndex1",
  "HandIndex2",
  "HandIndex3",
  "HandMiddle1",
  "HandMiddle2",
  "HandMiddle3",
  "HandRing1",
  "HandRing2",
  "HandRing3",
  "HandPinky1",
  "HandPinky2",
  "HandPinky3",
  "HandThumb2",
  "HandThumb3",
] as const;

const HAND_SEP_TIP_SUFFIXES = [
  "HandIndex3",
  "HandMiddle3",
  "HandRing3",
  "HandPinky3",
  "HandThumb3",
] as const;

export function getGriddyAntiClip(ctx: AntiClipContext) {
  const { person, shoulderSpan } = ctx;
  const minSkullDist = Math.max(0.135, shoulderSpan * 0.32);
  const minFaceDist = Math.max(0.115, shoulderSpan * 0.27);
  const minHandGap = 0.068;
  const candL = new THREE.Vector3();
  const candR = new THREE.Vector3();
  const bestPL = new THREE.Vector3();
  const bestPR = new THREE.Vector3();
  const sepDir = new THREE.Vector3();

  for (let iter = 0; iter < 8; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    const head = person.getObjectByName("mixamorigHead");
    const spine2 = person.getObjectByName("mixamorigSpine2");
    if (!torso || !head || !spine2) return;

    const pHead = relativePos(person, head);
    const pSpine2 = relativePos(person, spine2);
    const headUp = pHead.clone().sub(pSpine2);
    if (headUp.lengthSq() < 1e-6) headUp.copy(torso.up);
    else headUp.normalize();
    const skullSeg = new THREE.Line3(pHead, pHead.clone().addScaledVector(headUp, 0.14));
    const pFace = pHead.clone().addScaledVector(torso.fwd, 0.1).addScaledVector(headUp, 0.05);

    let moved = false;

    for (const side of ["Left", "Right"] as const) {
      const arm = person.getObjectByName(`mixamorig${side}Arm`);
      const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
      const hand = person.getObjectByName(`mixamorig${side}Hand`);
      if (!arm || !forearm || !hand) continue;
      const ownSign = side === "Left" ? 1 : -1;

      const headProbes: THREE.Object3D[] = [hand];
      for (const suffix of HEAD_PROBE_SUFFIXES) {
        const b = person.getObjectByName(`mixamorig${side}${suffix}`);
        if (b) headProbes.push(b);
      }

      let worstHeadPen = 0;
      let worstHeadBone: THREE.Object3D | null = null;
      const worstHeadPt = new THREE.Vector3();
      const worstHeadPush = new THREE.Vector3();

      for (const bone of headProbes) {
        const pt = relativePos(person, bone);
        const skullClosest = skullSeg.closestPointToPoint(pt, true, new THREE.Vector3());
        for (const [center, rad] of [
          [skullClosest, minSkullDist],
          [pFace, minFaceDist],
        ] as const) {
          const diff = pt.clone().sub(center);
          const d = diff.length();
          if (d < rad) {
            const pen = rad - d;
            if (pen > worstHeadPen) {
              worstHeadPen = pen;
              worstHeadBone = bone;
              worstHeadPt.copy(pt);
              const rawOut = diff.lengthSq() > 1e-6 ? diff.normalize() : torso.fwd.clone();
              worstHeadPush
                .copy(rawOut)
                .multiplyScalar(0.3)
                .addScaledVector(torso.fwd, 0.78)
                .addScaledVector(torso.left, ownSign * 0.24)
                .addScaledVector(torso.up, 0.08)
                .normalize();
            }
          }
        }
      }

      if (worstHeadPen > 0.001 && worstHeadBone) {
        const target = worstHeadPt.clone().addScaledVector(worstHeadPush, worstHeadPen + 0.007);
        rotateJointToward(person, forearm, worstHeadPt, target, 0.65);
        person.updateMatrixWorld(true);
        rotateJointToward(person, arm, relativePos(person, worstHeadBone), target, 0.55);
        moved = true;
      }
    }

    person.updateMatrixWorld(true);
    const armL = person.getObjectByName("mixamorigLeftArm");
    const elL = person.getObjectByName("mixamorigLeftForeArm");
    const haL = person.getObjectByName("mixamorigLeftHand");
    const armR = person.getObjectByName("mixamorigRightArm");
    const elR = person.getObjectByName("mixamorigRightForeArm");
    const haR = person.getObjectByName("mixamorigRightHand");
    if (armL && elL && haL && armR && elR && haR) {
      const pHaL = relativePos(person, haL);
      const pHaR = relativePos(person, haR);
      const segsL: [THREE.Vector3, THREE.Vector3][] = [];
      const segsR: [THREE.Vector3, THREE.Vector3][] = [];
      for (const suffix of HAND_SEP_TIP_SUFFIXES) {
        const bL = person.getObjectByName(`mixamorigLeft${suffix}`);
        if (bL) segsL.push([pHaL, relativePos(person, bL)]);
        const bR = person.getObjectByName(`mixamorigRight${suffix}`);
        if (bR) segsR.push([pHaR, relativePos(person, bR)]);
      }
      let bestD = Infinity;
      for (const [a0, a1] of segsL) {
        for (const [b0, b1] of segsR) {
          const d = closestPointsOnSegments(a0, a1, b0, b1, candL, candR);
          if (d < bestD) {
            bestD = d;
            bestPL.copy(candL);
            bestPR.copy(candR);
          }
        }
      }
      if (bestD < minHandGap) {
        const need = minHandGap - bestD + 0.008;
        const ramp = Math.min(1, (minHandGap - bestD) / 0.018);
        sepDir.subVectors(bestPL, bestPR);
        if (sepDir.lengthSq() < 1e-6) sepDir.copy(torso.left);
        else sepDir.normalize();
        const pushL = sepDir.clone().addScaledVector(torso.left, 0.35).normalize();
        const pushR = sepDir.clone().negate().addScaledVector(torso.left, -0.35).normalize();
        const tgtL = bestPL.clone().addScaledVector(pushL, need * 0.54);
        const tgtR = bestPR.clone().addScaledVector(pushR, need * 0.54);
        rotateJointToward(person, armL, bestPL, tgtL, 0.65 * ramp);
        rotateJointToward(person, armR, bestPR, tgtR, 0.65 * ramp);
        person.updateMatrixWorld(true);
        rotateJointToward(person, elL, bestPL, tgtL, 0.3 * ramp);
        rotateJointToward(person, elR, bestPR, tgtR, 0.3 * ramp);
        moved = true;
      }
    }

    if (!moved) break;
  }
}

export function getGriddyFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = GET_GRIDDY_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const raw = Math.abs(u - center);
    const d = Math.min(raw, 1 - raw);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };

  const groove = Math.sin(u * Math.PI * 11) ** 2;
  const gogglesPeak = pulse(0.568, 0.085);
  const backSwing = Math.max(pulse(0.065, 0.045), pulse(0.32, 0.05), pulse(0.7, 0.05));

  const smile = THREE.MathUtils.clamp(0.44 + 0.14 * groove + 0.24 * gogglesPeak, 0, 0.88);
  const smirkR = 0.16 + 0.1 * gogglesPeak + 0.08 * backSwing;
  const cheek = smile * 0.54;
  const browUp = THREE.MathUtils.clamp(0.14 + 0.16 * groove + 0.42 * gogglesPeak, 0, 0.82);

  return {
    mouthSmileLeft: Math.max(0, smile - smirkR * 0.35),
    mouthSmileRight: Math.min(0.94, smile + smirkR * 0.65),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: THREE.MathUtils.clamp(0.2 + 0.16 * gogglesPeak + 0.08 * groove, 0, 0.6),
    eyeSquintRight: THREE.MathUtils.clamp(0.2 + 0.16 * gogglesPeak + 0.08 * groove, 0, 0.6),
    jawOpen: THREE.MathUtils.clamp(0.06 + 0.08 * groove + 0.24 * gogglesPeak, 0, 0.55),
    browInnerUp: browUp * 0.48,
    browOuterUpLeft: browUp * 0.62,
    browOuterUpRight: Math.min(0.88, browUp * 0.72 + 0.14 * gogglesPeak),
  };
}

export const GET_GRIDDY_DANCE: FortniteDanceDefinition = {
  id: "get-griddy",
  name: "Get Griddy",
  clipName: "Fortnite_Get_Griddy",
  description:
    "Iconic Get Griddy heel-tap swagger with rhythmic back-and-forth double arm swings and eye-goggle hand pose",
  loop: true,
  bpm: 105.3,
  credit: GET_GRIDDY_CREDIT,
  data: GET_GRIDDY_DATA,
  clavicleScale: 0.45,
  handTimelineL: GET_GRIDDY_HAND_TIMELINE_L,
  handTimelineR: GET_GRIDDY_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 10,
    headPitchMinDeg: 28,
    torsoClearance: true,
    thighClearance: true,
    minThighGap: 0.14,
    legClearance: true,
    maxStepDeg: 38,
  },
  polish: getGriddyPolish,
  antiClip: getGriddyAntiClip,
  face: getGriddyFace,
};

export default GET_GRIDDY_DANCE;
