import * as THREE from "three";

import { HAND_POSES, relativePos, relativeQuat } from "../hands";
import {
  clampHeadSkyStare,
  computeTorsoFrame,
  rotateJointToward,
  solveFullArmTorsoClearance,
  windowWeight,
} from "../solvers";
import type {
  AntiClipContext,
  ChoreographyPolishContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";
import { GANGNAM_STYLE_DATA } from "./gangnam-style-data";

export const GANGNAM_STYLE_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Gangnam Style Emote",
  source: "Fortnite EID_Psychic_7SO2Z (Hulasemoos VMD)",
  author: "Epic Games / Hulasemoos",
  url: "https://www.youtube.com/watch?v=kvQ6yzHVEv8",
  license: "Non-commercial (credit Fortnite / Epic Games)",
} as const;

const GANGNAM_STYLE_HAND_TIMELINE: HandTimeline = [
  [0.0, HAND_POSES.FIST],
  [3.32, HAND_POSES.FIST],
  [3.52, HAND_POSES.TUCK],
  [7.02, HAND_POSES.TUCK],
  [7.22, HAND_POSES.FIST],
  [10.56, HAND_POSES.FIST],
  [10.76, HAND_POSES.TUCK],
  [14.2, HAND_POSES.TUCK],
  [14.4, HAND_POSES.FIST],
  [14.533, HAND_POSES.FIST],
];

export const GANGNAM_STYLE_HAND_TIMELINE_L: HandTimeline = GANGNAM_STYLE_HAND_TIMELINE;
export const GANGNAM_STYLE_HAND_TIMELINE_R: HandTimeline = GANGNAM_STYLE_HAND_TIMELINE;

const HAND_PROBE_SUFFIXES = [
  "",
  "Thumb1",
  "Thumb2",
  "Thumb3",
  "Index1",
  "Index2",
  "Index3",
  "Middle1",
  "Middle2",
  "Middle3",
  "Ring1",
  "Ring2",
  "Ring3",
  "Pinky1",
  "Pinky2",
  "Pinky3",
] as const;

interface GangnamRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
  hips: THREE.Object3D | null;
  neck: THREE.Object3D | null;
  head: THREE.Object3D | null;
  armL: THREE.Object3D | null;
  foreL: THREE.Object3D | null;
  handL: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  foreR: THREE.Object3D | null;
  handR: THREE.Object3D | null;
  mid2L: THREE.Object3D | null;
  mid2R: THREE.Object3D | null;
  thighL: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  thighR: THREE.Object3D | null;
  legR: THREE.Object3D | null;
  tipsL: THREE.Object3D[];
  tipsR: THREE.Object3D[];
}

const gangnamRigCache = new WeakMap<THREE.Object3D, GangnamRigCache>();

const _upAxis = new THREE.Vector3(0, 1, 0);
const _yawQ = new THREE.Quaternion();
const _worldQ = new THREE.Quaternion();
const _parentWorldQ = new THREE.Quaternion();
const _restHeadInv = new THREE.Quaternion();
const _headDeltaQ = new THREE.Quaternion();
const _headFwd = new THREE.Vector3();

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
const _preHand = new THREE.Vector3();
const _postHand = new THREE.Vector3();

const _pHL = new THREE.Vector3();
const _pHR = new THREE.Vector3();
const _pElL = new THREE.Vector3();
const _pElR = new THREE.Vector3();
const _targetL = new THREE.Vector3();
const _targetR = new THREE.Vector3();
const _blendTarget = new THREE.Vector3();
const _off = new THREE.Vector3();
const _elbowTarget = new THREE.Vector3();
const _hipTarget = new THREE.Vector3();
const _liveHand = new THREE.Vector3();

const _segD1 = new THREE.Vector3();
const _segD2 = new THREE.Vector3();
const _segR = new THREE.Vector3();
const _thighProbeA = new THREE.Vector3();
const _thighProbeB = new THREE.Vector3();
const _handA = new THREE.Vector3();
const _handB = new THREE.Vector3();
const _ptHand = new THREE.Vector3();
const _ptThigh = new THREE.Vector3();
const _bestHandPt = new THREE.Vector3();
const _bestThighPt = new THREE.Vector3();
const _thighSeg = new THREE.Line3();
const _handSeg = new THREE.Line3();
const _push = new THREE.Vector3();
const _target = new THREE.Vector3();
const _livePt = new THREE.Vector3();

const _foreSegL = new THREE.Line3();
const _foreSegR = new THREE.Line3();
const _candL = new THREE.Vector3();
const _candR = new THREE.Vector3();
const _bestPL = new THREE.Vector3();
const _bestPR = new THREE.Vector3();
const _sepDir = new THREE.Vector3();
const _pushR = new THREE.Vector3();
const _pushL = new THREE.Vector3();
const _tipPosL: THREE.Vector3[] = Array.from(
  { length: HAND_PROBE_SUFFIXES.length },
  () => new THREE.Vector3(),
);
const _tipPosR: THREE.Vector3[] = Array.from(
  { length: HAND_PROBE_SUFFIXES.length },
  () => new THREE.Vector3(),
);

const _pHead = new THREE.Vector3();
const _pNeck = new THREE.Vector3();
const _headUp = new THREE.Vector3();
const _crownTop = new THREE.Vector3();
const _skullSeg = new THREE.Line3();
const _closest = new THREE.Vector3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();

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
    if (parentIdx >= 0) {
      _mLocal.multiplyMatrices(skel.boneInverses[parentIdx]!, _mInv);
    } else {
      _mLocal.copy(_mInv);
    }
    _mLocal.decompose(_vPos, out, _vScl);
    found = true;
  });
  return out;
}

function getGangnamRigCache(person: THREE.Object3D): GangnamRigCache {
  let cached = gangnamRigCache.get(person);
  if (!cached) {
    const tipsL: THREE.Object3D[] = [];
    const tipsR: THREE.Object3D[] = [];
    for (const suffix of HAND_PROBE_SUFFIXES) {
      const bL = person.getObjectByName(`mixamorigLeftHand${suffix}`);
      if (bL) tipsL.push(bL);
      const bR = person.getObjectByName(`mixamorigRightHand${suffix}`);
      if (bR) tipsR.push(bR);
    }
    const handL = person.getObjectByName("mixamorigLeftHand") ?? null;
    const handR = person.getObjectByName("mixamorigRightHand") ?? null;
    cached = {
      bindArmL: extractBindLocalQuat(person, "mixamorigLeftArm"),
      bindArmR: extractBindLocalQuat(person, "mixamorigRightArm"),
      hips: person.getObjectByName("mixamorigHips") ?? null,
      neck: person.getObjectByName("mixamorigNeck") ?? null,
      head: person.getObjectByName("mixamorigHead") ?? null,
      armL: person.getObjectByName("mixamorigLeftArm") ?? null,
      foreL: person.getObjectByName("mixamorigLeftForeArm") ?? null,
      handL,
      armR: person.getObjectByName("mixamorigRightArm") ?? null,
      foreR: person.getObjectByName("mixamorigRightForeArm") ?? null,
      handR,
      mid2L: person.getObjectByName("mixamorigLeftHandMiddle2") ?? handL,
      mid2R: person.getObjectByName("mixamorigRightHandMiddle2") ?? handR,
      thighL: person.getObjectByName("mixamorigLeftUpLeg") ?? null,
      legL: person.getObjectByName("mixamorigLeftLeg") ?? null,
      thighR: person.getObjectByName("mixamorigRightUpLeg") ?? null,
      legR: person.getObjectByName("mixamorigRightLeg") ?? null,
      tipsL,
      tipsR,
    };
    gangnamRigCache.set(person, cached);
  }
  return cached;
}

function clampHumerusAxialTwist(
  person: THREE.Object3D,
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D | null,
  bindLocalQuat: THREE.Quaternion,
  kneeDeg: number,
  maxDeg: number,
  preserveHandAim = true,
): boolean {
  if (forearm.position.lengthSq() < 1e-6) return false;
  _axis.copy(forearm.position).normalize();
  _qDelta.copy(bindLocalQuat).invert().multiply(arm.quaternion).normalize();
  if (_qDelta.w < 0) _qDelta.set(-_qDelta.x, -_qDelta.y, -_qDelta.z, -_qDelta.w);

  const proj = _qDelta.x * _axis.x + _qDelta.y * _axis.y + _qDelta.z * _axis.z;
  _qTwist.set(_axis.x * proj, _axis.y * proj, _axis.z * proj, _qDelta.w);
  if (_qTwist.lengthSq() < 1e-10) return false;
  _qTwist.normalize();
  if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, -_qTwist.y, -_qTwist.z, -_qTwist.w);

  const sinHalf = Math.hypot(_qTwist.x, _qTwist.y, _qTwist.z);
  const absTwist = 2 * Math.atan2(sinHalf, _qTwist.w);
  const kneeRad = THREE.MathUtils.degToRad(kneeDeg);
  if (absTwist <= kneeRad) return false;

  if (preserveHandAim && hand) {
    person.updateMatrixWorld(true);
    relativePos(person, hand, _preHand);
  }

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
    const residual = sign * (absTwist - clampedAbs) * 0.45;
    _foreAxis.copy(hand.position).normalize();
    _qForeRoll.setFromAxisAngle(_foreAxis, residual);
    forearm.quaternion.multiply(_qForeRoll).normalize();
  }

  if (preserveHandAim && hand) {
    arm.updateWorldMatrix(false, true);
    relativePos(person, hand, _postHand);
    rotateJointToward(person, forearm, _postHand, _preHand, 0.85);
  }
  return true;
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

function rotateWorldY(person: THREE.Object3D, bone: THREE.Object3D, rad: number) {
  person.updateMatrixWorld(true);
  _yawQ.setFromAxisAngle(_upAxis, rad);
  relativeQuat(person, bone, _worldQ).premultiply(_yawQ);
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    relativeQuat(person, bone.parent, _parentWorldQ);
    bone.quaternion.copy(_parentWorldQ.invert().multiply(_worldQ));
  } else {
    bone.quaternion.copy(_worldQ);
  }
}

function wrapWindowWeight(
  t: number,
  duration: number,
  a: number,
  b: number,
  fadeIn: number,
  fadeOut: number,
): number {
  return Math.max(
    windowWeight(t, a, b, fadeIn, fadeOut),
    windowWeight(t - duration, a, b, fadeIn, fadeOut),
    windowWeight(t + duration, a, b, fadeIn, fadeOut),
  );
}

function gangnamRideWeight(t: number, duration: number): number {
  return Math.max(
    wrapWindowWeight(t, duration, -0.28, 1.92, 0.24, 0.18),
    windowWeight(t, 7.12, 9.22, 0.2, 0.18),
  );
}

function gangnamRightFrontOffset(t: number): number {
  return 0.048 * gangnamRideWeight(t, GANGNAM_STYLE_DATA.duration);
}

export function gangnamStylePolish(ctx: ChoreographyPolishContext) {
  const { person, t, duration, shoulderSpan, restHeadFwd, restHeadQuat } = ctx;
  const cache = getGangnamRigCache(person);
  const { hips, neck, head, armL, foreL, handL, armR, foreR, handR } = cache;
  const s = shoulderSpan / 0.42;

  if (armL && foreL) clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
  if (armR && foreR) clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);

  const wFrontGallop = windowWeight(t, 10.5, duration, 0.34, 0.45);
  if (wFrontGallop > 0.005 && hips) {
    rotateWorldY(person, hips, THREE.MathUtils.degToRad(86 * wFrontGallop));
    if (head) {
      person.updateMatrixWorld(true);
      relativeQuat(person, head, _worldQ);
      _restHeadInv.copy(restHeadQuat).invert();
      _headDeltaQ.copy(_worldQ).multiply(_restHeadInv);
      _headFwd.copy(restHeadFwd).applyQuaternion(_headDeltaQ);
      const curYaw = Math.atan2(_headFwd.x, _headFwd.z);
      const fixYaw = -curYaw * 0.88 * wFrontGallop;
      if (neck) {
        rotateWorldY(person, neck, fixYaw * 0.45);
        rotateWorldY(person, head, fixYaw * 0.55);
      } else {
        rotateWorldY(person, head, fixYaw);
      }
      clampHeadSkyStare(person, restHeadFwd, restHeadQuat, 9);
    }
  }

  const wRide = gangnamRideWeight(t, duration);
  if (wRide > 0.01 && armL && armR && foreL && foreR && handL && handR) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (torso) {
      relativePos(person, handL, _pHL);
      relativePos(person, handR, _pHR);
      const bounceL = _off.subVectors(_pHL, torso.spine2).dot(torso.up);
      const bounceR = _off.subVectors(_pHR, torso.spine2).dot(torso.up);
      const baseBounce = THREE.MathUtils.clamp((bounceL + bounceR) * 0.5, -0.14 * s, 0.14 * s);

      _targetL
        .copy(torso.spine2)
        .addScaledVector(torso.left, -0.024 * s)
        .addScaledVector(torso.up, baseBounce - 0.052 * s)
        .addScaledVector(torso.fwd, 0.315 * s);

      _targetR
        .copy(torso.spine2)
        .addScaledVector(torso.left, 0.024 * s)
        .addScaledVector(torso.up, baseBounce + 0.068 * s)
        .addScaledVector(torso.fwd, 0.415 * s);

      _blendTarget.copy(_pHL).lerp(_targetL, 0.55 * wRide);
      rotateJointToward(person, foreL, _pHL, _blendTarget, 0.75);
      _blendTarget.copy(_pHR).lerp(_targetR, 0.55 * wRide);
      rotateJointToward(person, foreR, _pHR, _blendTarget, 0.75);
      person.updateMatrixWorld(true);

      relativePos(person, handL, _pHL);
      _blendTarget.copy(_pHL).lerp(_targetL, 0.8 * wRide);
      rotateJointToward(person, armL, _pHL, _blendTarget, 1);

      relativePos(person, handR, _pHR);
      _blendTarget.copy(_pHR).lerp(_targetR, 0.8 * wRide);
      rotateJointToward(person, armR, _pHR, _blendTarget, 1);
    }
  }

  const wLasso1 = windowWeight(t, 1.88, 3.52, 0.16, 0.26);
  const wLasso2 = windowWeight(t, 9.16, 10.8, 0.16, 0.26);
  const wLasso = Math.max(wLasso1, wLasso2);
  if (wLasso > 0.01) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (torso) {
      if (armL && handL) {
        relativePos(person, handL, _pHL);
        _targetL
          .copy(torso.spine2)
          .addScaledVector(torso.left, 0.07 * s)
          .addScaledVector(torso.up, 0.03 * s)
          .addScaledVector(torso.fwd, 0.34 * s);
        _blendTarget.copy(_pHL).lerp(_targetL, 0.42 * wLasso);
        rotateJointToward(person, armL, _pHL, _blendTarget, 1);
      }

      if (armR && foreR && handR) {
        relativePos(person, foreR, _pElR);
        relativePos(person, handR, _pHR);
        _off.subVectors(_pHR, torso.head);
        const rawLeft = _off.dot(torso.left);
        const rawUp = _off.dot(torso.up);
        const rawFwd = _off.dot(torso.fwd);

        const spinLeft = THREE.MathUtils.clamp((rawLeft + 0.48 * s) * 0.72, -0.11 * s, 0.11 * s);
        const spinFwd = THREE.MathUtils.clamp((rawFwd - 0.12 * s) * 0.72, -0.11 * s, 0.11 * s);
        const spinUp = THREE.MathUtils.clamp((rawUp - 0.11 * s) * 0.35, -0.045 * s, 0.065 * s);

        _elbowTarget
          .copy(torso.head)
          .addScaledVector(torso.left, -0.35 * s + spinLeft * 0.32)
          .addScaledVector(torso.up, 0.065 * s + spinUp * 0.25)
          .addScaledVector(torso.fwd, 0.09 * s + spinFwd * 0.32);

        _targetR
          .copy(torso.head)
          .addScaledVector(torso.left, -0.25 * s + spinLeft)
          .addScaledVector(torso.up, 0.295 * s + spinUp)
          .addScaledVector(torso.fwd, 0.13 * s + spinFwd);

        _blendTarget.copy(_pElR).lerp(_elbowTarget, 0.82 * wLasso);
        rotateJointToward(person, armR, _pElR, _blendTarget, 1);
        clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66, false);

        person.updateMatrixWorld(true);
        relativePos(person, handR, _pHR);
        _blendTarget.copy(_pHR).lerp(_targetR, 0.88 * wLasso);
        rotateJointToward(person, foreR, _pHR, _blendTarget, 1);

        person.updateMatrixWorld(true);
        relativePos(person, handR, _pHR);
        _blendTarget.copy(_pHR).lerp(_targetR, 0.45 * wLasso);
        rotateJointToward(person, armR, _pHR, _blendTarget, 0.75);
        clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66, true);
      }
    }
  }

  const wHips1 = windowWeight(t, 3.44, 7.12, 0.18, 0.18);
  const wHips2 = windowWeight(t, 10.7, 14.32, 0.18, 0.18);
  const wHips = Math.max(wHips1, wHips2);
  if (wHips > 0.01) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (torso) {
      for (const side of ["Left", "Right"] as const) {
        const arm = side === "Left" ? armL : armR;
        const el = side === "Left" ? foreL : foreR;
        const hand = side === "Left" ? handL : handR;
        if (!arm || !el || !hand) continue;
        const ownSign = side === "Left" ? 1 : -1;
        relativePos(person, el, _pElL);
        _elbowTarget
          .copy(torso.spine)
          .addScaledVector(torso.left, ownSign * 0.41 * s)
          .addScaledVector(torso.up, 0.125 * s)
          .addScaledVector(torso.fwd, -0.045 * s);
        _hipTarget
          .copy(torso.hips)
          .addScaledVector(torso.left, ownSign * 0.23 * s)
          .addScaledVector(torso.up, 0.125 * s)
          .addScaledVector(torso.fwd, 0.03 * s);
        _blendTarget.copy(_pElL).lerp(_elbowTarget, 0.62 * wHips);
        rotateJointToward(person, arm, _pElL, _blendTarget, 1);
        person.updateMatrixWorld(true);
        relativePos(person, hand, _liveHand);
        _blendTarget.copy(_liveHand).lerp(_hipTarget, 0.7 * wHips);
        rotateJointToward(person, el, _liveHand, _blendTarget, 0.9);
      }
    }
  }

  if (armL && foreL) clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
  if (armR && foreR) clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
}

function solveLassoCrownClearance(
  person: THREE.Object3D,
  cache: GangnamRigCache,
  minCrownGap: number,
) {
  const { head, neck, armR, foreR, handR, tipsR } = cache;
  if (!head || !neck || !armR || !foreR || !handR) return;

  for (let iter = 0; iter < 6; iter++) {
    person.updateMatrixWorld(true);
    relativePos(person, head, _pHead);
    relativePos(person, neck, _pNeck);
    _headUp.subVectors(_pHead, _pNeck).normalize();
    _crownTop.copy(_pHead).addScaledVector(_headUp, 0.22);
    _skullSeg.set(_pNeck, _crownTop);

    relativePos(person, foreR, _pElR);
    relativePos(person, handR, _pHR);

    let worstNeed = 0;
    let worstBone: THREE.Object3D | null = null;
    let worstFrac = 1;

    const dFore = closestPointsOnSegments(_pElR, _pHR, _pNeck, _crownTop, _candR, _closest);
    if (dFore < minCrownGap) {
      const need = minCrownGap - dFore;
      if (need > worstNeed) {
        worstNeed = need;
        _worstPt.copy(_candR);
        _worstPush.subVectors(_candR, _closest);
        worstBone = null;
        _foreSegR.set(_pElR, _pHR);
        worstFrac = _foreSegR.closestPointToPointParameter(_candR, true);
      }
    }

    for (let i = 0; i < tipsR.length; i++) {
      const bone = tipsR[i]!;
      relativePos(person, bone, _candR);
      _skullSeg.closestPointToPoint(_candR, true, _closest);
      const d = _candR.distanceTo(_closest);
      if (d < minCrownGap) {
        const need = minCrownGap - d;
        if (need > worstNeed) {
          worstNeed = need;
          _worstPt.copy(_candR);
          _worstPush.subVectors(_candR, _closest);
          worstBone = bone;
        }
      }
    }

    if (worstNeed <= 0.001) break;
    const torso = computeTorsoFrame(person);
    if (_worstPush.lengthSq() < 1e-6) {
      if (torso) _worstPush.copy(torso.left).multiplyScalar(-1);
      else _worstPush.set(-1, 0.5, 0.3);
    }
    _worstPush.normalize();
    if (torso) {
      _worstPush
        .addScaledVector(torso.left, -0.35)
        .addScaledVector(torso.up, 0.35)
        .addScaledVector(torso.fwd, 0.2)
        .normalize();
    }
    _target.copy(_worstPt).addScaledVector(_worstPush, worstNeed + 0.008);
    rotateJointToward(person, armR, _worstPt, _target, 0.7);
    clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
    person.updateMatrixWorld(true);
    if (worstBone) {
      relativePos(person, worstBone, _livePt);
    } else {
      relativePos(person, foreR, _pElR);
      relativePos(person, handR, _pHR);
      _livePt.copy(_pElR).lerp(_pHR, worstFrac);
    }
    rotateJointToward(person, foreR, _livePt, _target, 0.55);
  }
}

function solveHipGallopThighClearance(
  person: THREE.Object3D,
  cache: GangnamRigCache,
  hipSpan: number,
  weight: number,
) {
  const { armL, foreL, handL, armR, foreR, handR } = cache;
  if (!armL || !foreL || !handL || !armR || !foreR || !handR) return;

  const minThighGap = Math.max(0.148, hipSpan * 0.8);
  let torso: ReturnType<typeof computeTorsoFrame> = null;

  for (const side of ["Left", "Right"] as const) {
    const arm = side === "Left" ? armL : armR;
    const forearm = side === "Left" ? foreL : foreR;
    const hand = side === "Left" ? handL : handR;
    const bindQ = side === "Left" ? cache.bindArmL : cache.bindArmR;
    const mid2 = side === "Left" ? cache.mid2L : cache.mid2R;
    const thigh = side === "Left" ? cache.thighL : cache.thighR;
    const knee = side === "Left" ? cache.legL : cache.legR;
    if (!mid2 || !thigh || !knee) continue;
    const ownSign = side === "Left" ? 1 : -1;

    for (let iter = 0; iter < 5; iter++) {
      person.updateMatrixWorld(true);
      relativePos(person, thigh, _thighProbeA);
      relativePos(person, knee, _thighProbeB);
      relativePos(person, hand, _handA);
      relativePos(person, mid2, _handB);
      _thighSeg.set(_thighProbeA, _thighProbeB);
      _handSeg.set(_handA, _handB);

      let bestD = Infinity;
      let bestU = 0;
      for (let i = 0; i <= 3; i++) {
        const u = i / 3;
        _handSeg.at(u, _ptHand);
        _thighSeg.closestPointToPoint(_ptHand, true, _ptThigh);
        const d = _ptHand.distanceTo(_ptThigh);
        if (d < bestD) {
          bestD = d;
          bestU = u;
          _bestHandPt.copy(_ptHand);
          _bestThighPt.copy(_ptThigh);
        }
      }

      if (bestD >= minThighGap) break;
      if (!torso) torso = computeTorsoFrame(person);
      if (!torso) break;
      const deficit = minThighGap - bestD;
      const need = deficit + 0.004;
      const ramp = Math.min(1, deficit / 0.03) * weight;
      _push.subVectors(_bestHandPt, _bestThighPt);
      if (_push.lengthSq() < 1e-6) {
        _push.copy(torso.up);
      } else {
        _push.normalize();
      }
      const fwdDot = _push.dot(torso.fwd);
      if (fwdDot < 0) _push.addScaledVector(torso.fwd, -fwdDot);
      _push
        .addScaledVector(torso.up, 0.55)
        .addScaledVector(torso.left, ownSign * 0.25)
        .normalize();
      _target.copy(_bestHandPt).addScaledVector(_push, need);
      rotateJointToward(person, arm, _bestHandPt, _target, 0.65 * ramp);
      person.updateMatrixWorld(true);
      relativePos(person, hand, _handA);
      relativePos(person, mid2, _handB);
      _livePt.copy(_handA).lerp(_handB, bestU);
      rotateJointToward(person, forearm, _livePt, _target, 0.35 * ramp);
      clampHumerusAxialTwist(person, arm, forearm, hand, bindQ, 46, 66);
    }
  }
}

export function gangnamStyleAntiClip(ctx: AntiClipContext) {
  const { person, t, shoulderSpan, hipSpan } = ctx;
  const cache = getGangnamRigCache(person);
  const { armL, foreL, handL, armR, foreR, handR, tipsL, tipsR } = cache;
  if (!armL || !foreL || !handL || !armR || !foreR || !handR) return;

  const rightOff = gangnamRightFrontOffset(t);
  const gallopThighWeight = Math.max(
    windowWeight(t, 3.25, 7.2, 0.14, 0.14),
    windowWeight(t, 10.55, 14.3, 0.14, 0.14),
  );

  if (gallopThighWeight > 0.01) {
    solveHipGallopThighClearance(person, cache, hipSpan, gallopThighWeight);
  }

  const minForeFore = 0.078;
  const minTipOppFore = 0.058;
  const minTipOppTip = 0.042;
  const wRide = gangnamRideWeight(t, GANGNAM_STYLE_DATA.duration);

  for (let iter = 0; iter < 12; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) break;

    relativePos(person, foreL, _pElL);
    relativePos(person, handL, _pHL);
    relativePos(person, foreR, _pElR);
    relativePos(person, handR, _pHR);
    _foreSegL.set(_pElL, _pHL);
    _foreSegR.set(_pElR, _pHR);

    for (let i = 0; i < tipsL.length; i++) relativePos(person, tipsL[i]!, _tipPosL[i]!);
    for (let i = 0; i < tipsR.length; i++) relativePos(person, tipsR[i]!, _tipPosR[i]!);

    let worstNeed = 0;
    let bestBoneR: THREE.Object3D | null = null;
    let bestFracR = 1;
    let bestBoneL: THREE.Object3D | null = null;
    let bestFracL = 1;

    const dFore = closestPointsOnSegments(_pElL, _pHL, _pElR, _pHR, _candL, _candR);
    if (dFore < minForeFore) {
      const need = minForeFore - dFore;
      if (need > worstNeed) {
        worstNeed = need;
        _bestPL.copy(_candL);
        _bestPR.copy(_candR);
        bestBoneL = null;
        bestFracL = _foreSegL.closestPointToPointParameter(_candL, true);
        bestBoneR = null;
        bestFracR = _foreSegR.closestPointToPointParameter(_candR, true);
      }
    }

    for (let i = 0; i < tipsL.length; i++) {
      const pL = _tipPosL[i]!;
      const uR = _foreSegR.closestPointToPointParameter(pL, true);
      _foreSegR.at(uR, _candR);
      const d = pL.distanceTo(_candR);
      if (d < minTipOppFore) {
        const need = minTipOppFore - d;
        if (need > worstNeed) {
          worstNeed = need;
          _bestPL.copy(pL);
          _bestPR.copy(_candR);
          bestBoneL = tipsL[i]!;
          bestBoneR = null;
          bestFracR = uR;
        }
      }
    }

    for (let i = 0; i < tipsR.length; i++) {
      const pR = _tipPosR[i]!;
      const uL = _foreSegL.closestPointToPointParameter(pR, true);
      _foreSegL.at(uL, _candL);
      const d = pR.distanceTo(_candL);
      if (d < minTipOppFore) {
        const need = minTipOppFore - d;
        if (need > worstNeed) {
          worstNeed = need;
          _bestPL.copy(_candL);
          _bestPR.copy(pR);
          bestBoneL = null;
          bestFracL = uL;
          bestBoneR = tipsR[i]!;
        }
      }
    }

    for (let i = 0; i < tipsL.length; i++) {
      const pL = _tipPosL[i]!;
      for (let j = 0; j < tipsR.length; j++) {
        const pR = _tipPosR[j]!;
        const d = pL.distanceTo(pR);
        if (d < minTipOppTip) {
          const need = minTipOppTip - d;
          if (need > worstNeed) {
            worstNeed = need;
            _bestPL.copy(pL);
            _bestPR.copy(pR);
            bestBoneL = tipsL[i]!;
            bestBoneR = tipsR[j]!;
          }
        }
      }
    }

    if (worstNeed <= 0.001) break;
    const pushAmt = worstNeed + 0.007;
    const ramp = Math.min(1, worstNeed / 0.018);
    _sepDir.subVectors(_bestPR, _bestPL);
    if (_sepDir.lengthSq() < 1e-6) {
      _sepDir.copy(torso.fwd).multiplyScalar(0.8).addScaledVector(torso.up, 0.55).normalize();
    } else {
      _sepDir.normalize();
    }

    const fwdDot = _sepDir.dot(torso.fwd);
    const frontBias = THREE.MathUtils.clamp((0.55 - fwdDot) / 0.9, 0, 1);

    _pushR
      .copy(_sepDir)
      .multiplyScalar(1 - 0.3 * wRide)
      .addScaledVector(torso.fwd, 0.5 + 0.7 * frontBias + 0.45 * wRide)
      .addScaledVector(torso.up, 0.42 + 0.35 * wRide)
      .normalize();

    _pushL.copy(_sepDir).negate();
    const lFwd = _pushL.dot(torso.fwd);
    if (lFwd < 0) _pushL.addScaledVector(torso.fwd, -lFwd * 0.85);
    _pushL.addScaledVector(torso.up, -(0.35 + 0.3 * wRide)).addScaledVector(torso.left, 0.2);
    if (_pushL.lengthSq() < 1e-6) _pushL.copy(torso.up).multiplyScalar(-1);
    else _pushL.normalize();

    _targetR.copy(_bestPR).addScaledVector(_pushR, pushAmt * 0.78);
    _targetL.copy(_bestPL).addScaledVector(_pushL, pushAmt * 0.28);

    rotateJointToward(person, armR, _bestPR, _targetR, 0.72 * ramp);
    rotateJointToward(person, armL, _bestPL, _targetL, 0.42 * ramp);
    clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
    clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);

    person.updateMatrixWorld(true);
    if (bestBoneR) {
      relativePos(person, bestBoneR, _livePt);
    } else {
      relativePos(person, foreR, _pElR);
      relativePos(person, handR, _pHR);
      _livePt.copy(_pElR).lerp(_pHR, bestFracR);
    }
    rotateJointToward(person, foreR, _livePt, _targetR, 0.48 * ramp);

    if (bestBoneL) {
      relativePos(person, bestBoneL, _livePt);
    } else {
      relativePos(person, foreL, _pElL);
      relativePos(person, handL, _pHL);
      _livePt.copy(_pElL).lerp(_pHL, bestFracL);
    }
    rotateJointToward(person, foreL, _livePt, _targetL, 0.32 * ramp);

    solveFullArmTorsoClearance(person, "Left", { shoulderSpan, hipSpan });
    solveFullArmTorsoClearance(person, "Right", {
      shoulderSpan,
      hipSpan,
      extraFrontOffset: rightOff,
    });
    clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
    clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
  }

  solveLassoCrownClearance(person, cache, 0.175);

  solveFullArmTorsoClearance(person, "Left", { shoulderSpan, hipSpan });
  solveFullArmTorsoClearance(person, "Right", {
    shoulderSpan,
    hipSpan,
    extraFrontOffset: rightOff,
  });

  clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
  clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);

  if (gallopThighWeight > 0.01) {
    solveHipGallopThighClearance(person, cache, hipSpan, gallopThighWeight);
  }
}

export function gangnamStyleFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = GANGNAM_STYLE_DATA.duration;
  const wrapped = ((safeT % dur) + dur) % dur;
  const beatPhase = (wrapped * 132) / 60;
  const beatPulse = Math.max(0, Math.sin(beatPhase * Math.PI * 2)) ** 2;

  const lasso1 = windowWeight(wrapped, 1.85, 3.45, 0.2, 0.2);
  const lasso2 = windowWeight(wrapped, 9.15, 10.72, 0.2, 0.2);
  const lasso = Math.max(lasso1, lasso2);

  const side1 = windowWeight(wrapped, 3.55, 7.05, 0.25, 0.25);
  const side2 = windowWeight(wrapped, 10.8, 14.2, 0.25, 0.25);
  const side = Math.max(side1, side2);

  const hype = Math.min(1, 0.58 + 0.22 * beatPulse + 0.2 * lasso);
  const smileL = THREE.MathUtils.clamp(hype - 0.1 * side, 0, 0.94);
  const smileR = THREE.MathUtils.clamp(hype + 0.08 * side, 0, 0.96);
  const jawOpen = THREE.MathUtils.clamp(0.1 + 0.18 * beatPulse + 0.26 * lasso, 0, 0.65);
  const browUp = THREE.MathUtils.clamp(0.2 + 0.24 * beatPulse + 0.28 * lasso + 0.15 * side, 0, 0.85);

  return {
    mouthSmileLeft: smileL,
    mouthSmileRight: smileR,
    cheekSquintLeft: smileL * 0.56,
    cheekSquintRight: smileR * 0.56,
    eyeSquintLeft: 0.22 + 0.16 * beatPulse + 0.12 * side,
    eyeSquintRight: 0.22 + 0.16 * beatPulse + 0.12 * side,
    jawOpen,
    browInnerUp: browUp * 0.55,
    browOuterUpLeft: browUp * 0.65,
    browOuterUpRight: Math.min(0.88, browUp * 0.7 + 0.18 * side),
  };
}

export const GANGNAM_STYLE_DANCE: FortniteDanceDefinition = {
  id: "gangnam-style",
  name: "Gangnam Style",
  clipName: "Fortnite_Gangnam_Style",
  description:
    "Iconic crossed-wrists horse-riding bounce, overhead lasso spin, and sideways hip-gallop loop",
  loop: true,
  bpm: 132,
  credit: GANGNAM_STYLE_CREDIT,
  data: GANGNAM_STYLE_DATA,
  clavicleScale: 0.45,
  handTimelineL: GANGNAM_STYLE_HAND_TIMELINE_L,
  handTimelineR: GANGNAM_STYLE_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    torsoClearance: true,
    fullArmTorsoClearance: true,
    legClearance: true,
    maxStepDeg: 48,
    crossedArms: [
      { start: -0.05, end: 1.9, frontSide: "Right", fadeIn: 0.02, fadeOut: 0.16 },
      { start: 7.15, end: 9.18, frontSide: "Right", fadeIn: 0.16, fadeOut: 0.16 },
      { start: 14.28, end: 14.58, frontSide: "Right", fadeIn: 0.14, fadeOut: 0.02 },
    ],
    rightFrontOffset: gangnamRightFrontOffset,
  },
  polish: gangnamStylePolish,
  antiClip: gangnamStyleAntiClip,
  face: gangnamStyleFace,
};

export default GANGNAM_STYLE_DANCE;
