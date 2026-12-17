import * as THREE from "three";

import { HAND_POSES, relativePos } from "../hands";
import {
  computeTorsoFrame,
  rotateJointToward,
  windowWeight,
} from "../solvers";
import type {
  AntiClipContext,
  ChoreographyPolishContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandPose,
  HandTimeline,
} from "../types";
import { BILLY_BOUNCE_DATA } from "./billy-bounce-data";

export const BILLY_BOUNCE_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Billy Bounce",
  source: "Billy Bounce",
  author: "honorplay001",
  url: "https://sketchfab.com/3d-models/billy-bounce-9e1769501e06475ca65223ea3155a2d1",
  license: "CC BY 4.0",
} as const;

const BILLY_CROSS: HandPose = {
  index: 0.2,
  middle: 0.22,
  ring: 0.26,
  pinky: 0.3,
  thumb: 0.38,
  wristRelax: 0.92,
};

export const BILLY_BOUNCE_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.TUCK],
  [0.5, HAND_POSES.LOOSE],
  [1.4, HAND_POSES.TUCK],
  [2.0, HAND_POSES.LOOSE],
  [2.5, HAND_POSES.FIST],
  [3.1, HAND_POSES.JAZZ],
  [4.0, HAND_POSES.TUCK],
  [5.7, HAND_POSES.FIST],
  [6.3, HAND_POSES.LOOSE],
  [7.85, HAND_POSES.LOOSE],
  [8.05, BILLY_CROSS],
  [8.85, BILLY_CROSS],
  [9.05, HAND_POSES.JAZZ],
  [9.5, HAND_POSES.FIST],
  [10.8, HAND_POSES.FIST],
  [11.233, HAND_POSES.TUCK],
];

export const BILLY_BOUNCE_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.TUCK],
  [0.5, HAND_POSES.FIST],
  [1.5, HAND_POSES.TUCK],
  [2.0, HAND_POSES.FIST],
  [2.6, HAND_POSES.LOOSE],
  [3.4, HAND_POSES.FIST],
  [4.0, HAND_POSES.TUCK],
  [5.8, HAND_POSES.TUCK],
  [6.8, HAND_POSES.LOOSE],
  [7.85, HAND_POSES.LOOSE],
  [8.05, BILLY_CROSS],
  [8.85, BILLY_CROSS],
  [9.05, HAND_POSES.JAZZ],
  [9.8, HAND_POSES.FIST],
  [10.7, HAND_POSES.FIST],
  [11.233, HAND_POSES.TUCK],
];

const HAND_PROBE_SUFFIXES = [
  "",
  "Thumb2",
  "Thumb3",
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring2",
  "Ring3",
  "Pinky2",
  "Pinky3",
] as const;

interface BillyRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
  armL: THREE.Object3D | null;
  foreL: THREE.Object3D | null;
  handL: THREE.Object3D | null;
  mid1L: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  foreR: THREE.Object3D | null;
  handR: THREE.Object3D | null;
  mid1R: THREE.Object3D | null;
  thighL: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  thighR: THREE.Object3D | null;
  legR: THREE.Object3D | null;
  tipsL: THREE.Object3D[];
  tipsR: THREE.Object3D[];
}

const billyRigCache = new WeakMap<THREE.Object3D, BillyRigCache>();

const _mInv = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _vPos = new THREE.Vector3();
const _vScl = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qTwistInv = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qClamped = new THREE.Quaternion();
const _axis = new THREE.Vector3();

const _segD1 = new THREE.Vector3();
const _segD2 = new THREE.Vector3();
const _segR = new THREE.Vector3();

const _armPos = new THREE.Vector3();
const _crossPushR = new THREE.Vector3();
const _crossPushL = new THREE.Vector3();
const _pElL = new THREE.Vector3();
const _pHaL = new THREE.Vector3();
const _pElR = new THREE.Vector3();
const _pHaR = new THREE.Vector3();
const _pL = new THREE.Vector3();
const _pR = new THREE.Vector3();
const _tL = new THREE.Vector3();
const _tR = new THREE.Vector3();
const _candL = new THREE.Vector3();
const _candR = new THREE.Vector3();
const _bestPL = new THREE.Vector3();
const _bestPR = new THREE.Vector3();
const _sepDir = new THREE.Vector3();
const _pushR = new THREE.Vector3();
const _pushL = new THREE.Vector3();
const _midL = new THREE.Vector3();
const _midR = new THREE.Vector3();
const _foreSegL = new THREE.Line3();
const _foreSegR = new THREE.Line3();
const _thighSegL = new THREE.Line3();
const _thighSegR = new THREE.Line3();
const _pThighL = new THREE.Vector3();
const _pLegL = new THREE.Vector3();
const _pThighR = new THREE.Vector3();
const _pLegR = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _pelvisLow = new THREE.Vector3();
const _torsoAxis = new THREE.Line3();
const _off = new THREE.Vector3();
const _probePt = new THREE.Vector3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();
const _target = new THREE.Vector3();
const _livePt = new THREE.Vector3();
const _away = new THREE.Vector3();
const _preHand = new THREE.Vector3();
const _postHand = new THREE.Vector3();
const _tipPosL: THREE.Vector3[] = Array.from(
  { length: HAND_PROBE_SUFFIXES.length },
  () => new THREE.Vector3(),
);
const _tipPosR: THREE.Vector3[] = Array.from(
  { length: HAND_PROBE_SUFFIXES.length },
  () => new THREE.Vector3(),
);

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

function getBillyRigCache(person: THREE.Object3D): BillyRigCache {
  let cached = billyRigCache.get(person);
  if (!cached) {
    const tipsL: THREE.Object3D[] = [];
    const tipsR: THREE.Object3D[] = [];
    for (const suffix of HAND_PROBE_SUFFIXES) {
      const bL = person.getObjectByName(`mixamorigLeftHand${suffix}`);
      if (bL) tipsL.push(bL);
      const bR = person.getObjectByName(`mixamorigRightHand${suffix}`);
      if (bR) tipsR.push(bR);
    }
    cached = {
      bindArmL: extractBindLocalQuat(person, "mixamorigLeftArm"),
      bindArmR: extractBindLocalQuat(person, "mixamorigRightArm"),
      armL: person.getObjectByName("mixamorigLeftArm") ?? null,
      foreL: person.getObjectByName("mixamorigLeftForeArm") ?? null,
      handL: person.getObjectByName("mixamorigLeftHand") ?? null,
      mid1L: person.getObjectByName("mixamorigLeftHandMiddle1") ?? null,
      armR: person.getObjectByName("mixamorigRightArm") ?? null,
      foreR: person.getObjectByName("mixamorigRightForeArm") ?? null,
      handR: person.getObjectByName("mixamorigRightHand") ?? null,
      mid1R: person.getObjectByName("mixamorigRightHandMiddle1") ?? null,
      thighL: person.getObjectByName("mixamorigLeftUpLeg") ?? null,
      legL: person.getObjectByName("mixamorigLeftLeg") ?? null,
      thighR: person.getObjectByName("mixamorigRightUpLeg") ?? null,
      legR: person.getObjectByName("mixamorigRightLeg") ?? null,
      tipsL,
      tipsR,
    };
    billyRigCache.set(person, cached);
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

  if (preserveHandAim && hand) {
    arm.updateWorldMatrix(false, true);
    relativePos(person, hand, _postHand);
    rotateJointToward(person, forearm, _postHand, _preHand, 1);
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

function billyBounceRightFrontOffset(t: number): number {
  return 0.032 * windowWeight(t, 8.0, 8.95, 0.22, 0.22);
}

function solveFingertipTorsoEllipsoid(
  person: THREE.Object3D,
  side: "Left" | "Right",
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  tips: readonly THREE.Object3D[],
  bindQ: THREE.Quaternion,
  shoulderSpan: number,
  hipSpan: number,
  extraFrontOffset: number,
): boolean {
  const ownSign = side === "Left" ? 1 : -1;
  let movedAny = false;

  for (let iter = 0; iter < 10; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return movedAny;

    _pelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.1);
    _torsoAxis.set(_pelvisLow, torso.spine2);
    const torsoH = torso.spine2.distanceTo(torso.hips);

    relativePos(person, arm, _armPos);
    relativePos(person, forearm, _pElL);
    relativePos(person, hand, _pHaL);
    const elFwd = _off.subVectors(_pElL, torso.spine2).dot(torso.fwd);
    const haFwd = _off.subVectors(_pHaL, torso.hips).dot(torso.fwd);
    const distalFwd = 0.65 * haFwd + 0.35 * elFwd;
    const smoothFwd = THREE.MathUtils.clamp((distalFwd + 0.05) / 0.14, -1, 1);
    const smoothSide = Math.sqrt(Math.max(0.04, 1 - smoothFwd * smoothFwd * 0.92));

    let worstPen = 0;
    let worstBone: THREE.Object3D | null = null;
    let worstForeFrac = -1;
    let worstPreferForearm = false;

    const evalPoint = (
      pt: THREE.Vector3,
      pad: number,
      isUpper: boolean,
      preferForearm: boolean,
      bone: THREE.Object3D | null,
      foreFrac: number,
    ) => {
      const yRel = _off.subVectors(pt, torso.hips).dot(torso.up);
      if (yRel < -0.22 || yRel > torsoH + 0.18) return;
      const yFade =
        THREE.MathUtils.smoothstep(yRel, -0.22, -0.11) *
        (1 - THREE.MathUtils.smoothstep(yRel, torsoH + 0.08, torsoH + 0.18));
      if (yFade <= 0.001) return;

      _torsoAxis.closestPointToPoint(pt, true, _closest);
      _off.subVectors(pt, _closest);
      const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
      const fwdCenter = THREE.MathUtils.lerp(0.014, 0.036, hFrac);
      const dFwd = _off.dot(torso.fwd) - fwdCenter;
      const dSide = _off.dot(torso.left);
      const rFwdFront = Math.max(
        0.14,
        shoulderSpan * THREE.MathUtils.lerp(0.34, 0.385, hFrac) + pad + extraFrontOffset,
      );
      const rFwdBack = Math.max(
        0.17,
        Math.max(hipSpan * 0.72, shoulderSpan * 0.36) + fwdCenter + pad + 0.012,
      );
      const sidePad = isUpper ? pad * 0.65 : pad;
      const sideBase =
        dFwd < 0
          ? THREE.MathUtils.lerp(0.41, 0.45, hFrac)
          : THREE.MathUtils.lerp(0.39, 0.43, hFrac);
      const rSide = Math.max(0.132, shoulderSpan * sideBase + sidePad);

      const rFwd = dFwd >= 0 ? rFwdFront : rFwdBack;
      const uFwd = dFwd / rFwd;
      const uSide = dSide / rSide;
      const ellip = Math.hypot(uFwd, uSide);
      if (ellip < 1.0) {
        const pen = (1.0 - ellip) * Math.max(rFwd, rSide) * yFade;
        if (pen > worstPen) {
          worstPen = pen;
          worstBone = bone;
          worstForeFrac = foreFrac;
          worstPreferForearm = preferForearm;
          _worstPt.copy(pt);
          const backMix = THREE.MathUtils.clamp(-dFwd / 0.08, 0, 1);
          const sideSign = THREE.MathUtils.lerp(
            THREE.MathUtils.clamp(dSide / 0.06, -1, 1),
            ownSign,
            backMix,
          );
          const sideMix = Math.max(smoothSide, Math.abs(uSide) * 0.45);
          _worstPush
            .copy(torso.fwd)
            .multiplyScalar(smoothFwd)
            .addScaledVector(torso.left, sideSign * sideMix);
          if (_worstPush.lengthSq() < 1e-6) _worstPush.copy(torso.fwd);
          else _worstPush.normalize();
        }
      }
    };

    _probePt.copy(_armPos).lerp(_pElL, 0.5);
    evalPoint(_probePt, 0.038, true, false, null, -1);
    _probePt.copy(_armPos).lerp(_pElL, 0.75);
    evalPoint(_probePt, 0.042, true, false, null, -1);
    evalPoint(_pElL, 0.048, false, false, forearm, -1);
    _probePt.copy(_pElL).lerp(_pHaL, 0.25);
    evalPoint(_probePt, 0.048, false, false, null, 0.25);
    _probePt.copy(_pElL).lerp(_pHaL, 0.55);
    evalPoint(_probePt, 0.05, false, false, null, 0.55);
    _probePt.copy(_pElL).lerp(_pHaL, 0.78);
    evalPoint(_probePt, 0.05, false, true, null, 0.78);

    for (let i = 0; i < tips.length; i++) {
      const bone = tips[i]!;
      relativePos(person, bone, _probePt);
      evalPoint(_probePt, bone === hand ? 0.054 : 0.048, false, true, bone, -1);
    }

    if (worstPen <= 0.002) break;
    const ramp = Math.min(1, worstPen / 0.015);
    _target.copy(_worstPt).addScaledVector(_worstPush, worstPen + 0.006 * ramp);
    const foreGate = worstPreferForearm ? THREE.MathUtils.smoothstep(Math.abs(elFwd), 0.02, 0.08) : 0;
    rotateJointToward(person, arm, _worstPt, _target, (foreGate > 0.01 ? 0.65 : 0.72) * ramp);
    clampHumerusAxialTwist(person, arm, forearm, hand, bindQ, 46, 66);
    if (foreGate > 0.01) {
      person.updateMatrixWorld(true);
      if (worstBone) {
        relativePos(person, worstBone, _livePt);
      } else if (worstForeFrac >= 0) {
        relativePos(person, forearm, _pElL);
        relativePos(person, hand, _pHaL);
        _livePt.copy(_pElL).lerp(_pHaL, worstForeFrac);
      } else {
        _livePt.copy(_worstPt);
      }
      rotateJointToward(person, forearm, _livePt, _target, 0.48 * foreGate * ramp);
    }
    movedAny = true;
  }

  return movedAny;
}

function solveFullHandThighClearance(
  person: THREE.Object3D,
  cache: BillyRigCache,
  side: "Left" | "Right",
  minGap: number,
): boolean {
  const arm = side === "Left" ? cache.armL : cache.armR;
  const forearm = side === "Left" ? cache.foreL : cache.foreR;
  const hand = side === "Left" ? cache.handL : cache.handR;
  const tips = side === "Left" ? cache.tipsL : cache.tipsR;
  const bindQ = side === "Left" ? cache.bindArmL : cache.bindArmR;
  const { thighL, legL, thighR, legR } = cache;
  if (!arm || !forearm || !hand || !thighL || !legL || !thighR || !legR) return false;

  const ownSign = side === "Left" ? 1 : -1;
  let movedAny = false;

  for (let iter = 0; iter < 5; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return movedAny;

    relativePos(person, thighL, _pThighL);
    relativePos(person, legL, _pLegL);
    relativePos(person, thighR, _pThighR);
    relativePos(person, legR, _pLegR);
    _thighSegL.set(_pThighL, _pLegL);
    _thighSegR.set(_pThighR, _pLegR);

    let worstPen = 0;
    let worstBone: THREE.Object3D | null = null;

    for (let i = 0; i < tips.length; i++) {
      const bone = tips[i]!;
      relativePos(person, bone, _probePt);
      for (let s = 0; s < 2; s++) {
        const seg = s === 0 ? _thighSegL : _thighSegR;
        seg.closestPointToPoint(_probePt, true, _closest);
        const d = _probePt.distanceTo(_closest);
        if (d < minGap) {
          const pen = minGap - d;
          if (pen > worstPen) {
            worstPen = pen;
            worstBone = bone;
            _worstPt.copy(_probePt);
            _away.subVectors(_probePt, _closest);
            _away.y *= 0.2;
            _away
              .addScaledVector(torso.left, ownSign * 0.14)
              .addScaledVector(torso.fwd, 0.08);
            if (_away.lengthSq() < 1e-6) _away.copy(torso.left).multiplyScalar(ownSign);
            _worstPush.copy(_away).normalize();
          }
        }
      }
    }

    if (worstPen <= 0.002 || !worstBone) break;
    const ramp = Math.min(1, worstPen / 0.018);
    _target.copy(_worstPt).addScaledVector(_worstPush, worstPen + 0.008 * ramp);
    rotateJointToward(person, arm, _worstPt, _target, 0.82 * ramp);
    clampHumerusAxialTwist(person, arm, forearm, hand, bindQ, 46, 66);
    person.updateMatrixWorld(true);
    relativePos(person, worstBone, _livePt);
    rotateJointToward(person, forearm, _livePt, _target, 0.4 * ramp);
    movedAny = true;
  }

  return movedAny;
}

export function billyBounceFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = BILLY_BOUNCE_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const raw = Math.abs(u - center);
    const d = Math.min(raw, 1 - raw);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const bounce = Math.sin(u * Math.PI * 16) ** 2;
  const pump = pulse(0.45, 0.08);
  const cross = pulse(0.75, 0.06);
  const peak = pulse(0.84, 0.06);

  const smile = Math.min(0.86, 0.46 + 0.16 * bounce + 0.18 * pump + 0.14 * peak);
  const smirkR = 0.16 * cross + 0.12 * bounce;
  const cheek = smile * 0.52;
  const browUp = 0.14 + 0.18 * bounce + 0.24 * pump + 0.22 * cross;

  return {
    mouthSmileLeft: Math.max(0, smile - smirkR * 0.35),
    mouthSmileRight: Math.min(0.92, smile + smirkR),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: 0.18 + 0.14 * cross + 0.1 * bounce,
    eyeSquintRight: 0.18 + 0.14 * cross + 0.1 * bounce,
    jawOpen: 0.05 + 0.08 * bounce + 0.12 * pump + 0.1 * peak,
    browInnerUp: browUp * 0.45,
    browOuterUpLeft: browUp * 0.6,
    browOuterUpRight: Math.min(0.85, browUp * 0.65 + 0.16 * cross),
  };
}

export function billyBouncePolish(ctx: ChoreographyPolishContext) {
  const { person, t } = ctx;
  const cache = getBillyRigCache(person);
  const { armL, foreL, handL, mid1L, armR, foreR, handR, mid1R } = cache;

  if (armL && foreL) {
    clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
  }
  if (armR && foreR) {
    clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
  }

  const wSwingR = Math.max(
    windowWeight(t, 2.55, 3.05, 0.16, 0.16),
    windowWeight(t, 9.18, 9.68, 0.16, 0.16),
  );
  const wSwingL = Math.max(
    windowWeight(t, 2.7, 3.2, 0.16, 0.16),
    windowWeight(t, 5.58, 6.08, 0.16, 0.16),
  );
  const wCross = windowWeight(t, 7.92, 9.02, 0.28, 0.28);
  if (wSwingR <= 0.01 && wSwingL <= 0.01 && wCross <= 0.01) return;

  person.updateMatrixWorld(true);
  const torso = computeTorsoFrame(person);
  if (!torso) return;

  if (wSwingR > 0.01 && armR && foreR && handR) {
    relativePos(person, handR, _pR);
    const fwdRel = _off.subVectors(_pR, torso.spine2).dot(torso.fwd);
    const wantFwd = 0.27;
    if (fwdRel < wantFwd) {
      const lift = (wantFwd - fwdRel) * wSwingR;
      _tR.copy(_pR).addScaledVector(torso.fwd, lift);
      rotateJointToward(person, armR, _pR, _tR, 0.8);
      clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
      person.updateMatrixWorld(true);
      relativePos(person, handR, _livePt);
      rotateJointToward(person, foreR, _livePt, _tR, 0.35);
    }
  }

  if (wSwingL > 0.01 && armL && foreL && handL) {
    relativePos(person, handL, _pL);
    const fwdRel = _off.subVectors(_pL, torso.spine2).dot(torso.fwd);
    const wantFwd = 0.27;
    if (fwdRel < wantFwd) {
      const lift = (wantFwd - fwdRel) * wSwingL;
      _tL.copy(_pL).addScaledVector(torso.fwd, lift);
      rotateJointToward(person, armL, _pL, _tL, 0.8);
      clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
      person.updateMatrixWorld(true);
      relativePos(person, handL, _livePt);
      rotateJointToward(person, foreL, _livePt, _tL, 0.35);
    }
  }

  if (wCross <= 0.01) return;

  if (armR && foreR && handR) {
    relativePos(person, handR, _pR);
    _tR
      .copy(_pR)
      .addScaledVector(torso.fwd, 0.138 * wCross)
      .addScaledVector(torso.up, 0.096 * wCross)
      .addScaledVector(torso.left, 0.052 * wCross);
    rotateJointToward(person, armR, _pR, _tR, 0.88);
    clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
    person.updateMatrixWorld(true);
    relativePos(person, handR, _livePt);
    rotateJointToward(person, foreR, _livePt, _tR, 0.32);
  }
  if (armL && handL) {
    relativePos(person, handL, _pL);
    _tL
      .copy(_pL)
      .addScaledVector(torso.up, -0.058 * wCross);
    rotateJointToward(person, armL, _pL, _tL, 0.78);
    if (foreL) clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
  }

  person.updateMatrixWorld(true);
  for (const [hand, mid1] of [
    [handL, mid1L],
    [handR, mid1R],
  ] as const) {
    if (!hand || !mid1) continue;
    relativePos(person, hand, _candL);
    relativePos(person, mid1, _candR);
    _off.subVectors(_candR, _candL);
    const len = _off.length();
    if (len > 1e-4 && _off.y < -0.01 * len) {
      _target.set(_candR.x, THREE.MathUtils.lerp(_candR.y, _candL.y, 0.72 * wCross), _candR.z);
      rotateJointToward(person, hand, _candR, _target, 0.85 * wCross);
    }
  }
}

export function billyBounceAntiClip(ctx: AntiClipContext) {
  const { person, t, shoulderSpan, hipSpan } = ctx;
  const cache = getBillyRigCache(person);
  const { armL, foreL, handL, armR, foreR, handR, tipsL, tipsR } = cache;
  if (!armL || !foreL || !handL || !armR || !foreR || !handR) return;

  const wCross = windowWeight(t, 7.92, 9.02, 0.28, 0.28);
  const rightOff = billyBounceRightFrontOffset(t);
  const minForeWrist = 0.082;
  const minHandHand = 0.072;
  const minTipOppFore = 0.063;
  const minTipOppTip = 0.061;

  for (let iter = 0; iter < 14; iter++) {
    let moved = false;

    if (
      solveFingertipTorsoEllipsoid(
        person,
        "Left",
        armL,
        foreL,
        handL,
        tipsL,
        cache.bindArmL,
        shoulderSpan,
        hipSpan,
        0,
      )
    ) {
      moved = true;
    }
    if (
      solveFingertipTorsoEllipsoid(
        person,
        "Right",
        armR,
        foreR,
        handR,
        tipsR,
        cache.bindArmR,
        shoulderSpan,
        hipSpan,
        rightOff,
      )
    ) {
      moved = true;
    }

    if (solveFullHandThighClearance(person, cache, "Left", 0.132)) moved = true;
    if (solveFullHandThighClearance(person, cache, "Right", 0.132)) moved = true;

    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) break;

    relativePos(person, foreL, _pElL);
    relativePos(person, handL, _pHaL);
    relativePos(person, foreR, _pElR);
    relativePos(person, handR, _pHaR);
    _foreSegL.set(_pElL, _pHaL);
    _foreSegR.set(_pElR, _pHaR);

    for (let i = 0; i < tipsL.length; i++) relativePos(person, tipsL[i]!, _tipPosL[i]!);
    for (let i = 0; i < tipsR.length; i++) relativePos(person, tipsR[i]!, _tipPosR[i]!);

    let worstNeed = 0;
    let bestBoneR: THREE.Object3D | null = null;
    let bestFracR = 1;

    const dFore = closestPointsOnSegments(_pElL, _pHaL, _pElR, _pHaR, _candL, _candR);
    if (dFore < minForeWrist) {
      const need = minForeWrist - dFore;
      if (need > worstNeed) {
        worstNeed = need;
        _bestPL.copy(_candL);
        _bestPR.copy(_candR);
        bestBoneR = null;
        bestFracR = _foreSegR.closestPointToPointParameter(_candR, true);
      }
    }

    const dHand = _pHaL.distanceTo(_pHaR);
    if (dHand < minHandHand) {
      const need = minHandHand - dHand;
      if (need > worstNeed) {
        worstNeed = need;
        _bestPL.copy(_pHaL);
        _bestPR.copy(_pHaR);
        bestBoneR = handR;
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
          bestBoneR = null;
          bestFracR = uR;
        }
      }
    }

    for (let i = 0; i < tipsR.length; i++) {
      const pR = _tipPosR[i]!;
      _foreSegL.closestPointToPoint(pR, true, _candL);
      const d = pR.distanceTo(_candL);
      if (d < minTipOppFore) {
        const need = minTipOppFore - d;
        if (need > worstNeed) {
          worstNeed = need;
          _bestPL.copy(_candL);
          _bestPR.copy(pR);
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
            bestBoneR = tipsR[j]!;
          }
        }
      }
    }

    if (worstNeed > 0.002) {
      const ramp = Math.min(1, worstNeed / 0.018);
      const pushAmt = worstNeed + 0.004 * ramp;

      _sepDir.subVectors(_bestPR, _bestPL);
      if (_sepDir.lengthSq() < 1e-6) {
        _sepDir.copy(torso.fwd).multiplyScalar(0.85).addScaledVector(torso.up, 0.52).normalize();
      } else {
        _sepDir.normalize();
      }
      const fwdDot = _sepDir.dot(torso.fwd);
      const frontBias = THREE.MathUtils.clamp((0.6 - fwdDot) / 0.9, 0, 1);

      _pushR
        .copy(_sepDir)
        .addScaledVector(torso.fwd, 0.55 + 0.85 * frontBias)
        .addScaledVector(torso.up, 0.22)
        .normalize();

      _pushL.copy(_sepDir).negate();
      const lFwd = _pushL.dot(torso.fwd);
      if (lFwd < 0) _pushL.addScaledVector(torso.fwd, -lFwd * 0.65);
      _pushL.addScaledVector(torso.left, 0.35).addScaledVector(torso.up, -0.2);
      if (_pushL.lengthSq() < 1e-6) _pushL.copy(torso.left);
      else _pushL.normalize();

      if (wCross > 0.001) {
        _crossPushR
          .copy(torso.fwd)
          .multiplyScalar(0.72)
          .addScaledVector(torso.up, 0.69)
          .normalize();
        _crossPushL
          .copy(torso.up)
          .multiplyScalar(-0.82)
          .addScaledVector(torso.left, 0.57)
          .normalize();
        _pushR.lerp(_crossPushR, wCross).normalize();
        _pushL.lerp(_crossPushL, wCross).normalize();
      }

      const wR = THREE.MathUtils.lerp(0.92, 0.96, wCross);
      const wL = THREE.MathUtils.lerp(0.18, 0.12, wCross);
      _tR.copy(_bestPR).addScaledVector(_pushR, pushAmt * wR);
      _tL.copy(_bestPL).addScaledVector(_pushL, pushAmt * wL);

      rotateJointToward(person, armR, _bestPR, _tR, 0.72 * ramp);
      rotateJointToward(person, armL, _bestPL, _tL, 0.32 * ramp);
      clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
      clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);

      person.updateMatrixWorld(true);
      if (bestBoneR) {
        relativePos(person, bestBoneR, _livePt);
      } else {
        relativePos(person, foreR, _pElR);
        relativePos(person, handR, _pHaR);
        _livePt.copy(_pElR).lerp(_pHaR, bestFracR);
      }
      rotateJointToward(person, foreR, _livePt, _tR, 0.42 * ramp);

      solveFingertipTorsoEllipsoid(
        person,
        "Left",
        armL,
        foreL,
        handL,
        tipsL,
        cache.bindArmL,
        shoulderSpan,
        hipSpan,
        0,
      );
      solveFingertipTorsoEllipsoid(
        person,
        "Right",
        armR,
        foreR,
        handR,
        tipsR,
        cache.bindArmR,
        shoulderSpan,
        hipSpan,
        rightOff,
      );
      moved = true;
    }

    if (!moved) break;
  }

  clampHumerusAxialTwist(person, armL, foreL, handL, cache.bindArmL, 46, 66);
  clampHumerusAxialTwist(person, armR, foreR, handR, cache.bindArmR, 46, 66);
}

export const BILLY_BOUNCE_DANCE: FortniteDanceDefinition = {
  id: "billy-bounce",
  name: "Billy Bounce",
  clipName: "Fortnite_Billy_Bounce",
  description:
    "Bouncy 85.4 BPM Billy Bounce shuffle with alternating skip hops, shoulder pumps, side leans, and crossed-arms groove",
  loop: true,
  bpm: 85.4,
  credit: BILLY_BOUNCE_CREDIT,
  data: BILLY_BOUNCE_DATA,
  clavicleScale: 0.45,
  handTimelineL: BILLY_BOUNCE_HAND_TIMELINE_L,
  handTimelineR: BILLY_BOUNCE_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    headPitchMinDeg: 20,
    legClearance: true,
    maxStepDeg: 45,
  },
  polish: billyBouncePolish,
  antiClip: billyBounceAntiClip,
  face: billyBounceFace,
};

export default BILLY_BOUNCE_DANCE;
