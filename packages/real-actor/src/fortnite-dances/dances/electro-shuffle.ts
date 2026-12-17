import * as THREE from "three";

import { HAND_POSES, relativePos } from "../hands";
import { computeTorsoFrame, rotateJointToward, windowWeight } from "../solvers";
import type {
  AntiClipContext,
  ChoreographyPolishContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandPose,
  HandTimeline,
} from "../types";
import { ELECTRO_SHUFFLE_DATA } from "./electro-shuffle-data";

export const ELECTRO_SHUFFLE_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Electro Shuffle",
  source: "fortnite_emotes_v2.mdl (@ElectroShuffle)",
  author: "Kodua / Franc1sco (Epic Games Fortnite port)",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended/blob/master/models/player/custom_player/kodua/fortnite_emotes_v2.mdl",
  license: "GPL-3.0",
} as const;

const SHUFFLE_CHOP: HandPose = {
  index: 0.08,
  middle: 0.08,
  ring: 0.12,
  pinky: 0.16,
  thumb: 0.14,
  wristRelax: 0.52,
};

const SHUFFLE_TUCK: HandPose = {
  ...HAND_POSES.TUCK,
  thumb: 0.28,
  wristRelax: 0.72,
};

export const ELECTRO_SHUFFLE_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.16, HAND_POSES.JAZZ],
  [0.58, HAND_POSES.OPEN],
  [0.85, HAND_POSES.LOOSE],
  [1.12, SHUFFLE_CHOP],
  [1.3, SHUFFLE_TUCK],
  [1.62, SHUFFLE_TUCK],
  [1.78, HAND_POSES.LOOSE],
  [1.99, SHUFFLE_CHOP],
  [2.26, HAND_POSES.JAZZ],
  [2.56, SHUFFLE_TUCK],
  [2.8, SHUFFLE_TUCK],
  [2.94, HAND_POSES.OPEN],
  [3.16, HAND_POSES.JAZZ],
  [3.36, SHUFFLE_TUCK],
  [3.63, HAND_POSES.FIST],
  [3.84, HAND_POSES.LOOSE],
  [4.24, HAND_POSES.LOOSE],
  [4.47, HAND_POSES.OPEN],
  [4.8, HAND_POSES.JAZZ],
  [4.98, SHUFFLE_TUCK],
  [5.19, HAND_POSES.LOOSE],
  [5.52, HAND_POSES.FIST],
  [6.08, HAND_POSES.FIST],
  [6.28, HAND_POSES.LOOSE],
  [6.51, SHUFFLE_TUCK],
  [6.77, SHUFFLE_CHOP],
  [7.04, HAND_POSES.OPEN],
  [7.34, HAND_POSES.JAZZ],
  [7.567, HAND_POSES.LOOSE],
];

export const ELECTRO_SHUFFLE_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.13, SHUFFLE_CHOP],
  [0.29, HAND_POSES.OPEN],
  [0.58, HAND_POSES.LOOSE],
  [0.99, HAND_POSES.LOOSE],
  [1.27, HAND_POSES.FIST],
  [1.48, SHUFFLE_CHOP],
  [1.78, HAND_POSES.LOOSE],
  [2.23, HAND_POSES.OPEN],
  [2.49, SHUFFLE_TUCK],
  [2.8, SHUFFLE_TUCK],
  [2.94, HAND_POSES.OPEN],
  [3.16, HAND_POSES.JAZZ],
  [3.39, SHUFFLE_CHOP],
  [4.26, HAND_POSES.LOOSE],
  [4.5, HAND_POSES.OPEN],
  [4.85, HAND_POSES.JAZZ],
  [5.13, HAND_POSES.LOOSE],
  [5.37, HAND_POSES.FIST],
  [5.97, HAND_POSES.FIST],
  [6.24, HAND_POSES.LOOSE],
  [6.48, SHUFFLE_TUCK],
  [6.75, SHUFFLE_CHOP],
  [7.04, HAND_POSES.OPEN],
  [7.34, HAND_POSES.JAZZ],
  [7.567, HAND_POSES.LOOSE],
];

interface ElectroRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
}

const rigCache = new WeakMap<THREE.Object3D, ElectroRigCache>();

const _mInv = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _vPos = new THREE.Vector3();
const _vScl = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qTwistInv = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qClampedTwist = new THREE.Quaternion();
const _axis = new THREE.Vector3();

const _skullPos = new THREE.Vector3();
const _skullBase = new THREE.Vector3();
const _skullUp = new THREE.Vector3();
const _skullTop = new THREE.Vector3();
const _skullSeg = new THREE.Line3();
const _closest = new THREE.Vector3();
const _probePt = new THREE.Vector3();
const _pushDir = new THREE.Vector3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();
const _sideBias = new THREE.Vector3();
const _upBias = new THREE.Vector3();
const _target = new THREE.Vector3();
const _livePt = new THREE.Vector3();
const _forePos = new THREE.Vector3();
const _handPos = new THREE.Vector3();

const _pelvisLow = new THREE.Vector3();
const _torsoAxis = new THREE.Line3();
const _off = new THREE.Vector3();
const _elPos = new THREE.Vector3();
const _haPos = new THREE.Vector3();

const SKULL_HAND_SUFFIXES = [
  "",
  "Thumb2",
  "Thumb3",
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring3",
  "Pinky3",
] as const;

const TORSO_TIP_SUFFIXES = [
  "Thumb2",
  "Thumb3",
  "Index3",
  "Middle3",
  "Ring3",
  "Pinky3",
] as const;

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

function getRigCache(person: THREE.Object3D): ElectroRigCache {
  let cached = rigCache.get(person);
  if (!cached) {
    cached = {
      bindArmL: extractBindLocalQuat(person, "mixamorigLeftArm"),
      bindArmR: extractBindLocalQuat(person, "mixamorigRightArm"),
    };
    rigCache.set(person, cached);
  }
  return cached;
}

function clampHumerusAxialTwist(
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  bindLocalQuat: THREE.Quaternion,
  kneeDeg: number,
  maxDeg: number,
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

  const maxRad = THREE.MathUtils.degToRad(maxDeg);
  const clampedAbs =
    kneeRad + (maxRad - kneeRad) * Math.tanh((absTwist - kneeRad) / (maxRad - kneeRad));
  const dot = _qTwist.x * _axis.x + _qTwist.y * _axis.y + _qTwist.z * _axis.z;
  const sign = dot >= 0 ? 1 : -1;

  _qTwistInv.copy(_qTwist).invert();
  _qSwing.copy(_qDelta).multiply(_qTwistInv).normalize();
  _qClampedTwist.setFromAxisAngle(_axis, sign * clampedAbs);
  arm.quaternion.copy(bindLocalQuat).multiply(_qSwing).multiply(_qClampedTwist).normalize();
  return true;
}

type SkullProbe =
  | { kind: "bone"; bone: THREE.Object3D; r: number; preferForearm: boolean }
  | { kind: "foreFrac"; frac: number; r: number; preferForearm: boolean };

function sampleSkullProbe(
  person: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  pr: SkullProbe,
  out: THREE.Vector3,
): THREE.Vector3 {
  if (pr.kind === "bone") return relativePos(person, pr.bone, out);
  relativePos(person, forearm, _forePos);
  relativePos(person, hand, _handPos);
  return out.copy(_forePos).lerp(_handPos, pr.frac);
}

function solveTorsoFingertipClearance(
  person: THREE.Object3D,
  side: "Left" | "Right",
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  bindQ: THREE.Quaternion,
  shoulderSpan: number,
  hipSpan: number,
  extraFrontOffset: number,
) {
  const tipBones: THREE.Object3D[] = [hand];
  for (const suffix of TORSO_TIP_SUFFIXES) {
    const b = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
    if (b) tipBones.push(b);
  }

  const ownSign = side === "Left" ? 1 : -1;
  const pad = 0.048;

  for (let iter = 0; iter < 6; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    _pelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.1);
    _torsoAxis.set(_pelvisLow, torso.spine2);
    const torsoH = torso.spine2.distanceTo(torso.hips);

    relativePos(person, forearm, _elPos);
    relativePos(person, hand, _haPos);
    const elFwd = _off.subVectors(_elPos, torso.spine2).dot(torso.fwd);
    const haFwd = _off.subVectors(_haPos, torso.hips).dot(torso.fwd);
    const distalFwd = 0.65 * haFwd + 0.35 * elFwd;
    const smoothFwd = THREE.MathUtils.clamp((distalFwd + 0.05) / 0.14, -1, 1);
    const smoothSide = Math.sqrt(Math.max(0.04, 1 - smoothFwd * smoothFwd * 0.92));

    let worstPen = 0;
    let worstBone: THREE.Object3D | null = null;

    for (const bone of tipBones) {
      relativePos(person, bone, _probePt);
      const yRel = _off.subVectors(_probePt, torso.hips).dot(torso.up);
      if (yRel < -0.14 || yRel > torsoH + 0.12) continue;

      _torsoAxis.closestPointToPoint(_probePt, true, _closest);
      _off.subVectors(_probePt, _closest);
      const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
      const fwdCenter = THREE.MathUtils.lerp(0.014, 0.036, hFrac);
      const dFwd = _off.dot(torso.fwd) - fwdCenter;
      const dSide = _off.dot(torso.left);
      const bonePad = bone === hand ? 0.052 : pad;
      const rFwdFront = Math.max(
        0.14,
        shoulderSpan * THREE.MathUtils.lerp(0.34, 0.385, hFrac) + bonePad + extraFrontOffset,
      );
      const rFwdBack = Math.max(
        0.17,
        Math.max(hipSpan * 0.72, shoulderSpan * 0.36) + fwdCenter + bonePad + 0.012,
      );
      const sideBase =
        dFwd < 0
          ? THREE.MathUtils.lerp(0.41, 0.45, hFrac)
          : THREE.MathUtils.lerp(0.39, 0.43, hFrac);
      const rSide = Math.max(0.132, shoulderSpan * sideBase + bonePad);

      const rFwd = dFwd >= 0 ? rFwdFront : rFwdBack;
      const uFwd = dFwd / rFwd;
      const uSide = dSide / rSide;
      const ellip = Math.hypot(uFwd, uSide);
      if (ellip < 1.0) {
        const pen = (1.0 - ellip) * Math.max(rFwd, rSide);
        if (pen > worstPen) {
          worstPen = pen;
          worstBone = bone;
          _worstPt.copy(_probePt);
          const sideSign = Math.abs(dSide) > 0.04 ? Math.sign(dSide) : ownSign;
          const sideMix = Math.max(smoothSide, Math.abs(uSide) * 0.45);
          _worstPush
            .copy(torso.fwd)
            .multiplyScalar(smoothFwd)
            .addScaledVector(torso.left, sideSign * sideMix)
            .normalize();
        }
      }
    }

    if (worstPen <= 0.002 || !worstBone) break;
    _target.copy(_worstPt).addScaledVector(_worstPush, worstPen + 0.006);
    const foreGate = THREE.MathUtils.smoothstep(Math.abs(elFwd), 0.02, 0.08);
    if (foreGate > 0.01) {
      rotateJointToward(person, arm, _worstPt, _target, 0.65);
      clampHumerusAxialTwist(arm, forearm, bindQ, 48, 68);
      person.updateMatrixWorld(true);
      relativePos(person, worstBone, _livePt);
      rotateJointToward(person, forearm, _livePt, _target, 0.55 * foreGate);
    } else {
      rotateJointToward(person, arm, _worstPt, _target, 0.72);
      clampHumerusAxialTwist(arm, forearm, bindQ, 48, 68);
    }
  }
}

function solveSkullClearance(
  person: THREE.Object3D,
  head: THREE.Object3D,
  spine2: THREE.Object3D,
  side: "Left" | "Right",
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  bindQ: THREE.Quaternion,
  shoulderSpan: number,
) {
  const skullRadius = Math.max(0.145, shoulderSpan * 0.36);
  const foreRadius = Math.max(0.13, shoulderSpan * 0.32);

  const probes: SkullProbe[] = [];
  for (const suffix of SKULL_HAND_SUFFIXES) {
    const bone = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
    if (bone) probes.push({ kind: "bone", bone, r: skullRadius, preferForearm: true });
  }
  probes.push(
    { kind: "bone", bone: forearm, r: foreRadius, preferForearm: false },
    { kind: "foreFrac", frac: 0.55, r: foreRadius, preferForearm: false },
    { kind: "foreFrac", frac: 0.75, r: foreRadius, preferForearm: false },
  );

  const ownSign = side === "Left" ? 1 : -1;
  const softMargin = 0.03;

  for (let iter = 0; iter < 8; iter++) {
    person.updateMatrixWorld(true);
    relativePos(person, head, _skullPos);
    relativePos(person, spine2, _skullUp);
    _skullUp.subVectors(_skullPos, _skullUp).normalize();
    _skullBase.copy(_skullPos).addScaledVector(_skullUp, 0.03);
    _skullTop.copy(_skullPos).addScaledVector(_skullUp, 0.23);
    _skullSeg.set(_skullBase, _skullTop);

    let worstPushAmt = 0;
    let worstProbe: SkullProbe | null = null;

    for (const pr of probes) {
      sampleSkullProbe(person, forearm, hand, pr, _probePt);
      _skullSeg.closestPointToPoint(_probePt, true, _closest);
      _pushDir.subVectors(_probePt, _closest);
      const dist = _pushDir.length();
      if (dist < pr.r + softMargin) {
        const pen = Math.max(0, pr.r - dist);
        const ramp = THREE.MathUtils.smoothstep(pr.r + softMargin - dist, 0, softMargin);
        const pushAmt = pen + ramp * 0.01;
        if (pushAmt > worstPushAmt) {
          worstPushAmt = pushAmt;
          worstProbe = pr;
          _worstPt.copy(_probePt);
          if (dist > 1e-4) {
            _worstPush.copy(_pushDir).divideScalar(dist);
          } else {
            const torso = computeTorsoFrame(person);
            if (torso) _worstPush.copy(torso.left).multiplyScalar(ownSign);
            else _worstPush.set(ownSign, 0, 0);
          }
        }
      }
    }

    if (worstPushAmt <= 0.002 || !worstProbe) break;
    const torso = computeTorsoFrame(person);
    if (torso) _sideBias.copy(torso.left).multiplyScalar(ownSign * 0.55);
    else _sideBias.set(ownSign * 0.55, 0, 0);
    _upBias.copy(_skullUp).multiplyScalar(0.35);
    _worstPush.add(_sideBias).add(_upBias).normalize();
    _target.copy(_worstPt).addScaledVector(_worstPush, worstPushAmt);
    if (worstProbe.preferForearm) {
      rotateJointToward(person, arm, _worstPt, _target, 0.72);
      clampHumerusAxialTwist(arm, forearm, bindQ, 48, 68);
      person.updateMatrixWorld(true);
      sampleSkullProbe(person, forearm, hand, worstProbe, _livePt);
      rotateJointToward(person, forearm, _livePt, _target, 0.55);
    } else {
      rotateJointToward(person, arm, _worstPt, _target, 0.8);
      clampHumerusAxialTwist(arm, forearm, bindQ, 48, 68);
    }
  }
}

export function electroShufflePolish(ctx: ChoreographyPolishContext) {
  const { person } = ctx;
  const cache = getRigCache(person);
  const armL = person.getObjectByName("mixamorigLeftArm");
  const foreL = person.getObjectByName("mixamorigLeftForeArm");
  const armR = person.getObjectByName("mixamorigRightArm");
  const foreR = person.getObjectByName("mixamorigRightForeArm");
  if (armL && foreL) clampHumerusAxialTwist(armL, foreL, cache.bindArmL, 48, 68);
  if (armR && foreR) clampHumerusAxialTwist(armR, foreR, cache.bindArmR, 48, 68);
}

export function electroShuffleAntiClip(ctx: AntiClipContext) {
  const { person, t, shoulderSpan, hipSpan } = ctx;
  const head = person.getObjectByName("mixamorigHead");
  const spine2 = person.getObjectByName("mixamorigSpine2");
  if (!head || !spine2) return;

  const cache = getRigCache(person);
  const leftSpinExtra = 0.025 * windowWeight(t, 3.4, 4.15, 0.14, 0.14);

  for (const side of ["Left", "Right"] as const) {
    const arm = person.getObjectByName(`mixamorig${side}Arm`);
    const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
    const hand = person.getObjectByName(`mixamorig${side}Hand`);
    if (!arm || !forearm || !hand) continue;

    const bindQ = side === "Left" ? cache.bindArmL : cache.bindArmR;
    const extraFront = side === "Left" ? leftSpinExtra : 0;

    clampHumerusAxialTwist(arm, forearm, bindQ, 48, 68);
    solveTorsoFingertipClearance(
      person,
      side,
      arm,
      forearm,
      hand,
      bindQ,
      shoulderSpan,
      hipSpan,
      extraFront,
    );
    solveSkullClearance(person, head, spine2, side, arm, forearm, hand, bindQ, shoulderSpan);
  }
}

export function electroShuffleFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = ELECTRO_SHUFFLE_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const raw = Math.abs(u - center);
    const d = Math.min(raw, 1 - raw);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const groove = Math.sin(u * Math.PI * 16) ** 2;
  const introArm = pulse(0.06, 0.05);
  const kneePop = pulse(0.29, 0.06);
  const spinV = pulse(0.39, 0.07);
  const doubleV = pulse(0.61, 0.07);
  const kickPop = pulse(0.79, 0.06);
  const finaleV = pulse(0.94, 0.06);

  const peak = Math.max(introArm, kneePop, spinV, doubleV, kickPop, finaleV);
  const smile = Math.min(0.92, 0.52 + 0.14 * groove + 0.26 * peak);
  const cheek = smile * 0.56;
  const browUp = Math.min(0.84, 0.16 + 0.12 * groove + 0.44 * peak);
  const smirk = 0.1 * (introArm + kickPop);

  return {
    mouthSmileLeft: THREE.MathUtils.clamp(smile - smirk * 0.2, 0, 1),
    mouthSmileRight: THREE.MathUtils.clamp(smile + smirk, 0, 1),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: THREE.MathUtils.clamp(0.18 + 0.14 * peak, 0, 1),
    eyeSquintRight: THREE.MathUtils.clamp(0.18 + 0.14 * peak, 0, 1),
    jawOpen: THREE.MathUtils.clamp(
      0.08 + 0.08 * groove + 0.2 * Math.max(spinV, doubleV, finaleV),
      0,
      1,
    ),
    browInnerUp: browUp * 0.48,
    browOuterUpLeft: browUp * 0.65,
    browOuterUpRight: Math.min(0.88, browUp * 0.68 + 0.12 * introArm),
  };
}

export const ELECTRO_SHUFFLE_DANCE: FortniteDanceDefinition = {
  id: "electro-shuffle",
  name: "Electro Shuffle",
  clipName: "Fortnite_Electro_Shuffle",
  description:
    "High-energy electro-house shuffling footwork, overhead arm pumps, 360 spin, side-step groove, and double-V finale",
  loop: true,
  bpm: 127,
  credit: ELECTRO_SHUFFLE_CREDIT,
  data: ELECTRO_SHUFFLE_DATA,
  clavicleScale: 0.45,
  handTimelineL: ELECTRO_SHUFFLE_HAND_TIMELINE_L,
  handTimelineR: ELECTRO_SHUFFLE_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    headPitchMinDeg: 14,
    fullArmTorsoClearance: true,
    leftFrontOffset: (t) => 0.025 * windowWeight(t, 3.4, 4.15, 0.14, 0.14),
    legClearance: true,
    maxStepDeg: 50,
    minKneeGapScale: 1.2,
    minShinGapScale: 0.78,
  },
  polish: electroShufflePolish,
  antiClip: electroShuffleAntiClip,
  face: electroShuffleFace,
};

export default ELECTRO_SHUFFLE_DANCE;
