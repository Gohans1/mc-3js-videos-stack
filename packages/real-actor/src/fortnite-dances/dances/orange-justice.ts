import * as THREE from "three";

import { HAND_POSES, relativePos } from "../hands";
import {
  computeTorsoFrame,
  rotateJointToward,
  solveFullArmTorsoClearance,
  windowWeight,
} from "../solvers";
import type {
  AntiClipContext,
  ChoreographyPolishContext,
  CrossedArmsWindow,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandPose,
  HandTimeline,
} from "../types";
import { ORANGE_JUSTICE_DATA } from "./orange-justice-data";

export const ORANGE_JUSTICE_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Orange Justice",
  source: "Orange Justice (NeonCat / Take 01)",
  author: "Coldary",
  url: "https://sketchfab.com/3d-models/orange-justice-31b3596641af4e238c1491c450cc6df5",
  license: "CC Attribution (CC BY 4.0)",
} as const;

const OJ_CHOP: HandPose = {
  index: 0.05,
  middle: 0.06,
  ring: 0.09,
  pinky: 0.12,
  thumb: 0.08,
  wristRelax: 0.52,
};

const OJ_PUMP: HandPose = {
  index: 0.48,
  middle: 0.54,
  ring: 0.6,
  pinky: 0.65,
  thumb: 0.36,
  wristRelax: 0.72,
};

export const ORANGE_JUSTICE_HAND_TIMELINE_L: HandTimeline = [
  [0.0, OJ_PUMP],
  [0.14, OJ_PUMP],
  [0.24, OJ_CHOP],
  [0.44, HAND_POSES.LOOSE],
  [0.82, HAND_POSES.LOOSE],
  [0.96, OJ_PUMP],
  [1.32, OJ_PUMP],
  [1.46, HAND_POSES.OPEN],
  [1.76, HAND_POSES.JAZZ],
  [1.98, HAND_POSES.LOOSE],
  [2.16, OJ_PUMP],
  [2.4, OJ_PUMP],
  [2.56, OJ_CHOP],
  [3.04, HAND_POSES.OPEN],
  [3.24, HAND_POSES.LOOSE],
  [3.48, OJ_CHOP],
  [3.76, HAND_POSES.OPEN],
  [4.02, HAND_POSES.JAZZ],
  [4.28, HAND_POSES.LOOSE],
  [4.46, OJ_PUMP],
  [4.76, OJ_PUMP],
  [4.92, OJ_CHOP],
  [5.48, HAND_POSES.LOOSE],
  [5.72, OJ_PUMP],
  [5.88, OJ_PUMP],
  [6.06, HAND_POSES.LOOSE],
  [6.22, OJ_PUMP],
  [6.2903, OJ_PUMP],
];

export const ORANGE_JUSTICE_HAND_TIMELINE_R: HandTimeline = [
  [0.0, OJ_PUMP],
  [0.14, OJ_PUMP],
  [0.24, OJ_CHOP],
  [0.75, HAND_POSES.OPEN],
  [0.96, OJ_PUMP],
  [1.32, OJ_PUMP],
  [1.46, HAND_POSES.OPEN],
  [1.76, HAND_POSES.JAZZ],
  [1.98, HAND_POSES.LOOSE],
  [2.16, OJ_PUMP],
  [2.4, OJ_PUMP],
  [2.56, OJ_CHOP],
  [3.02, HAND_POSES.OPEN],
  [3.24, HAND_POSES.LOOSE],
  [3.48, OJ_CHOP],
  [3.76, HAND_POSES.OPEN],
  [4.02, HAND_POSES.JAZZ],
  [4.28, HAND_POSES.LOOSE],
  [4.46, OJ_PUMP],
  [4.76, OJ_PUMP],
  [4.92, OJ_CHOP],
  [5.48, HAND_POSES.LOOSE],
  [5.72, OJ_PUMP],
  [5.88, OJ_PUMP],
  [6.06, HAND_POSES.LOOSE],
  [6.22, OJ_PUMP],
  [6.2903, OJ_PUMP],
];

interface OrangeJusticeRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
}

const ojRigCache = new WeakMap<THREE.Object3D, OrangeJusticeRigCache>();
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

function getOjRigCache(person: THREE.Object3D): OrangeJusticeRigCache {
  let cached = ojRigCache.get(person);
  if (!cached) {
    cached = {
      bindArmL: extractBindLocalQuat(person, "mixamorigLeftArm"),
      bindArmR: extractBindLocalQuat(person, "mixamorigRightArm"),
    };
    ojRigCache.set(person, cached);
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

export function orangeJusticePolish(ctx: ChoreographyPolishContext) {
  const { person } = ctx;
  const cache = getOjRigCache(person);
  const armL = person.getObjectByName("mixamorigLeftArm");
  const foreL = person.getObjectByName("mixamorigLeftForeArm");
  const handL = person.getObjectByName("mixamorigLeftHand") ?? null;
  const armR = person.getObjectByName("mixamorigRightArm");
  const foreR = person.getObjectByName("mixamorigRightForeArm");
  const handR = person.getObjectByName("mixamorigRightHand") ?? null;
  if (armL && foreL) clampHumerusAxialTwist(armL, foreL, handL, cache.bindArmL, 48, 68);
  if (armR && foreR) clampHumerusAxialTwist(armR, foreR, handR, cache.bindArmR, 48, 68);
}

const _segD1 = new THREE.Vector3();
const _segD2 = new THREE.Vector3();
const _segR = new THREE.Vector3();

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

const DISTAL_PROBE_SUFFIXES = [
  "HandMiddle2",
  "HandMiddle3",
  "HandIndex2",
  "HandIndex3",
  "HandPinky3",
  "HandThumb2",
  "HandThumb3",
] as const;

const TIP_SEG_SUFFIXES = ["HandMiddle3", "HandIndex3", "HandPinky3", "HandThumb3"] as const;

export function orangeJusticeAntiClip(ctx: AntiClipContext) {
  const { person, shoulderSpan, hipSpan } = ctx;
  const minHeadDist = Math.max(0.148, shoulderSpan * 0.35);
  const minThighDist = Math.max(0.14, hipSpan * 0.77);
  const minPelvisDist = Math.max(0.145, hipSpan * 0.8);
  const minArmGap = 0.078;
  const candL = new THREE.Vector3();
  const candR = new THREE.Vector3();
  const bestPL = new THREE.Vector3();
  const bestPR = new THREE.Vector3();
  const sepDir = new THREE.Vector3();

  for (let iter = 0; iter < 12; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    const head = person.getObjectByName("mixamorigHead");
    const thighL = person.getObjectByName("mixamorigLeftUpLeg");
    const legL = person.getObjectByName("mixamorigLeftLeg");
    const thighR = person.getObjectByName("mixamorigRightUpLeg");
    const legR = person.getObjectByName("mixamorigRightLeg");
    if (!torso || !head || !thighL || !legL || !thighR || !legR) return;

    const pHead = relativePos(person, head);
    const pSkull = pHead.clone().addScaledVector(torso.up, 0.075);
    const pPelvisLow = torso.hips.clone().addScaledVector(torso.up, -0.08);
    const thighSegs = [
      new THREE.Line3(relativePos(person, thighL), relativePos(person, legL)),
      new THREE.Line3(relativePos(person, thighR), relativePos(person, legR)),
    ];
    let moved = false;

    for (const side of ["Left", "Right"] as const) {
      const arm = person.getObjectByName(`mixamorig${side}Arm`);
      const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
      const hand = person.getObjectByName(`mixamorig${side}Hand`);
      if (!arm || !forearm || !hand) continue;
      const ownSign = side === "Left" ? 1 : -1;

      const pts: THREE.Vector3[] = [
        relativePos(person, hand),
        relativePos(person, forearm).lerp(relativePos(person, hand), 0.6),
      ];
      for (const suffix of DISTAL_PROBE_SUFFIXES) {
        const b = person.getObjectByName(`mixamorig${side}${suffix}`);
        if (b) pts.push(relativePos(person, b));
      }

      let worstNeed = 0;
      let worstPt: THREE.Vector3 | null = null;
      let worstPush: THREE.Vector3 | null = null;
      let worstKind: "head" | "thigh" = "thigh";

      for (const pt of pts) {
        for (const hCenter of [pHead, pSkull]) {
          const d = pt.distanceTo(hCenter);
          if (d < minHeadDist) {
            const need = minHeadDist - d;
            if (need > worstNeed) {
              worstNeed = need;
              worstPt = pt.clone();
              worstKind = "head";
              const out = pt.clone().sub(hCenter);
              if (out.lengthSq() < 1e-6) out.copy(torso.left).multiplyScalar(ownSign);
              else out.normalize();
              worstPush = out
                .addScaledVector(torso.left, ownSign * 0.45)
                .addScaledVector(torso.fwd, 0.35)
                .normalize();
            }
          }
        }

        const dPelvis = pt.distanceTo(pPelvisLow);
        if (dPelvis < minPelvisDist) {
          const need = minPelvisDist - dPelvis;
          if (need > worstNeed) {
            worstNeed = need;
            worstPt = pt.clone();
            worstKind = "thigh";
            worstPush = torso.left
              .clone()
              .multiplyScalar(ownSign * 0.72)
              .addScaledVector(torso.fwd, 0.55)
              .addScaledVector(torso.up, 0.35)
              .normalize();
          }
        }

        for (const seg of thighSegs) {
          const closest = seg.closestPointToPoint(pt, true, new THREE.Vector3());
          const diff = pt.clone().sub(closest);
          const d = diff.length();
          if (d < minThighDist) {
            const need = minThighDist - d;
            if (need > worstNeed) {
              worstNeed = need;
              worstPt = pt.clone();
              worstKind = "thigh";
              const out =
                diff.lengthSq() > 1e-6
                  ? diff.normalize()
                  : torso.left.clone().multiplyScalar(ownSign);
              worstPush = out
                .multiplyScalar(0.4)
                .addScaledVector(torso.left, ownSign * 0.65)
                .addScaledVector(torso.up, 0.52)
                .addScaledVector(torso.fwd, 0.38)
                .normalize();
            }
          }
        }
      }

      if (worstNeed > 0.002 && worstPt && worstPush) {
        const ramp = Math.min(1, worstNeed / 0.015);
        const target = worstPt.clone().addScaledVector(worstPush, worstNeed + 0.008);
        rotateJointToward(person, arm, worstPt, target, 0.85 * ramp);
        if (worstKind === "thigh") {
          person.updateMatrixWorld(true);
          rotateJointToward(person, forearm, worstPt, target, 0.45 * ramp);
        }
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
      const pElL = relativePos(person, elL);
      const pHaL = relativePos(person, haL);
      const pElR = relativePos(person, elR);
      const pHaR = relativePos(person, haR);
      const segsL: [THREE.Vector3, THREE.Vector3][] = [[pElL, pHaL]];
      const segsR: [THREE.Vector3, THREE.Vector3][] = [[pElR, pHaR]];
      for (const suffix of TIP_SEG_SUFFIXES) {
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

      if (bestD < minArmGap) {
        const need = minArmGap - bestD + 0.008;
        const ramp = Math.min(1, (minArmGap - bestD) / 0.02);
        sepDir.subVectors(bestPR, bestPL);
        if (sepDir.lengthSq() < 1e-6) {
          sepDir.copy(torso.fwd).multiplyScalar(0.85).addScaledVector(torso.up, 0.35).normalize();
        } else {
          sepDir.normalize();
        }
        const fwdDot = sepDir.dot(torso.fwd);
        const frontBias = THREE.MathUtils.clamp((0.35 - fwdDot) / 0.7, 0, 1);
        const pushR = sepDir
          .clone()
          .addScaledVector(torso.fwd, 0.35 + 0.55 * frontBias)
          .addScaledVector(torso.up, 0.18)
          .normalize();
        const pushL = sepDir
          .clone()
          .negate()
          .addScaledVector(torso.fwd, -(0.2 + 0.35 * frontBias))
          .addScaledVector(torso.left, 0.3)
          .addScaledVector(torso.up, 0.12)
          .normalize();
        const tgtR = bestPR.clone().addScaledVector(pushR, need * 0.55);
        const tgtL = bestPL.clone().addScaledVector(pushL, need * 0.55);
        rotateJointToward(person, armR, bestPR, tgtR, 0.58 * ramp);
        rotateJointToward(person, armL, bestPL, tgtL, 0.58 * ramp);
        person.updateMatrixWorld(true);
        rotateJointToward(person, elR, bestPR, tgtR, 0.22 * ramp);
        rotateJointToward(person, elL, bestPL, tgtL, 0.22 * ramp);
        solveFullArmTorsoClearance(person, "Left", { shoulderSpan, hipSpan });
        solveFullArmTorsoClearance(person, "Right", { shoulderSpan, hipSpan });
        moved = true;
      }
    }

    if (!moved) break;
  }
}

export function orangeJusticeFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = ORANGE_JUSTICE_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const raw = Math.abs(u - center);
    const d = Math.min(raw, 1 - raw);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const groove = Math.sin(u * Math.PI * 10) ** 2;
  const overhead = pulse(0.24, 0.06);
  const wideY = pulse(0.62, 0.07);
  const crouchPump = pulse(0.78, 0.07);
  const peak = Math.max(overhead, wideY, crouchPump);

  const smile = Math.min(0.92, 0.58 + 0.14 * groove + 0.2 * peak);
  const cheek = smile * 0.58;
  const browUp = Math.min(0.86, 0.22 + 0.16 * groove + 0.42 * peak);
  const smirkR = 0.1 * wideY + 0.08 * crouchPump;

  return {
    mouthSmileLeft: THREE.MathUtils.clamp(smile - smirkR * 0.2, 0, 1),
    mouthSmileRight: THREE.MathUtils.clamp(smile + smirkR, 0, 1),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: THREE.MathUtils.clamp(0.2 + 0.12 * peak, 0, 1),
    eyeSquintRight: THREE.MathUtils.clamp(0.2 + 0.12 * peak, 0, 1),
    jawOpen: THREE.MathUtils.clamp(0.08 + 0.08 * groove + 0.18 * peak, 0, 1),
    browInnerUp: browUp * 0.48,
    browOuterUpLeft: browUp * 0.68,
    browOuterUpRight: Math.min(0.9, browUp * 0.72 + 0.12 * overhead),
  };
}

const ORANGE_JUSTICE_CROSSED_ARMS: CrossedArmsWindow[] = [
  { start: -0.04, end: 0.16, frontSide: "Right", fadeIn: 0.02, fadeOut: 0.06 },
  { start: 2.12, end: 2.42, frontSide: "Right", fadeIn: 0.06, fadeOut: 0.06 },
  { start: 4.44, end: 4.64, frontSide: "Right", fadeIn: 0.06, fadeOut: 0.06 },
  { start: 5.68, end: 5.88, frontSide: "Right", fadeIn: 0.05, fadeOut: 0.05 },
  { start: 6.16, end: 6.33, frontSide: "Right", fadeIn: 0.06, fadeOut: 0.02 },
];

function orangeJusticeRightFrontOffset(t: number): number {
  let w = 0;
  for (const win of ORANGE_JUSTICE_CROSSED_ARMS) {
    w = Math.max(w, windowWeight(t, win.start, win.end, win.fadeIn ?? 0.05, win.fadeOut ?? 0.05));
  }
  return 0.018 * w;
}

export const ORANGE_JUSTICE_DANCE: FortniteDanceDefinition = {
  id: "orange-justice",
  name: "Orange Justice",
  clipName: "Fortnite_Orange_Justice",
  description:
    "Iconic Orange Shirt Kid crouched criss-cross arm swings, flat-palm chops, overhead pump, and wide-stance bounce",
  loop: true,
  bpm: 98.4,
  credit: ORANGE_JUSTICE_CREDIT,
  data: ORANGE_JUSTICE_DATA,
  clavicleScale: 0.45,
  handTimelineL: ORANGE_JUSTICE_HAND_TIMELINE_L,
  handTimelineR: ORANGE_JUSTICE_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    headPitchMinDeg: 18,
    torsoClearance: true,
    fullArmTorsoClearance: true,
    legClearance: true,
    maxStepDeg: 48,
    minKneeGapScale: 1.18,
    minShinGapScale: 0.75,
    crossedArms: ORANGE_JUSTICE_CROSSED_ARMS,
    rightFrontOffset: orangeJusticeRightFrontOffset,
  },
  polish: orangeJusticePolish,
  antiClip: orangeJusticeAntiClip,
  face: orangeJusticeFace,
};

export default ORANGE_JUSTICE_DANCE;
