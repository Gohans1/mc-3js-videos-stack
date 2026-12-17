import * as THREE from "three";

import { HAND_POSES, relativePos } from "../hands";
import { computeTorsoFrame, rotateJointToward, windowWeight } from "../solvers";
import type {
  ChoreographyPolishContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";
import { HYPE_DATA } from "./hype-data";

export const HYPE_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Hype (Shoot Dance)",
  source: "fortnite_emotes_v2.mdl (@Emote_Dance_Shoot)",
  author: "Epic Games / Kodua & Franc1sco",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended/blob/master/models/player/custom_player/kodua/fortnite_emotes_v2.mdl",
  license: "GPL-3.0",
} as const;

export const HYPE_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.TUCK],
  [0.24, HAND_POSES.LOOSE],
  [1.36, HAND_POSES.LOOSE],
  [1.54, HAND_POSES.FIST],
  [3.06, HAND_POSES.FIST],
  [3.24, HAND_POSES.TUCK],
  [3.367, HAND_POSES.TUCK],
];

export const HYPE_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.FIST],
  [3.367, HAND_POSES.FIST],
];

interface HypeRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
  plantedOnsetZ: number | null;
}

const rigCache = new WeakMap<THREE.Object3D, HypeRigCache>();

const _mInv = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _vPos = new THREE.Vector3();
const _vScl = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qClampedTwist = new THREE.Quaternion();
const _axis = new THREE.Vector3();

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

function getRigCache(person: THREE.Object3D): HypeRigCache {
  let cached = rigCache.get(person);
  if (!cached) {
    cached = {
      bindArmL: extractBindLocalQuat(person, "mixamorigLeftArm"),
      bindArmR: extractBindLocalQuat(person, "mixamorigRightArm"),
      plantedOnsetZ: null,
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
  const clampedAbs = kneeRad + (maxRad - kneeRad) * Math.tanh((absTwist - kneeRad) / (maxRad - kneeRad));
  const dot = _qTwist.x * _axis.x + _qTwist.y * _axis.y + _qTwist.z * _axis.z;
  const sign = dot >= 0 ? 1 : -1;

  _qSwing.copy(_qDelta).multiply(_qTwist.clone().invert()).normalize();
  _qClampedTwist.setFromAxisAngle(_axis, sign * clampedAbs);
  arm.quaternion.copy(bindLocalQuat).multiply(_qSwing).multiply(_qClampedTwist).normalize();
}

export function hypePolish(ctx: ChoreographyPolishContext) {
  const { person, t, frame, duration, shoulderSpan } = ctx;
  const cache = getRigCache(person);
  if (frame === 0) cache.plantedOnsetZ = null;

  const armL = person.getObjectByName("mixamorigLeftArm");
  const foreL = person.getObjectByName("mixamorigLeftForeArm");
  const handL = person.getObjectByName("mixamorigLeftHand");
  const armR = person.getObjectByName("mixamorigRightArm");
  const foreR = person.getObjectByName("mixamorigRightForeArm");
  const handR = person.getObjectByName("mixamorigRightHand");

  const wPhraseB = windowWeight(t, 1.36, 3.04, 0.24, 0.24);
  if (wPhraseB > 0.01 && armL && foreL && handL && armR && foreR && handR) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (torso) {
      const beatPeriod = duration / 8;
      const beatPulse = 0.5 + 0.5 * Math.cos(((t - 1.81) / beatPeriod) * Math.PI * 2);
      const torsoH = torso.spine2.distanceTo(torso.hips);
      const sides = [
        { sideSign: 1, arm: armL, fore: foreL, hand: handL },
        { sideSign: -1, arm: armR, fore: foreR, hand: handR },
      ] as const;

      for (const { sideSign, arm, fore, hand } of sides) {
        person.updateMatrixWorld(true);
        const pElb = relativePos(person, fore);
        const elbTarget = torso.hips
          .clone()
          .addScaledVector(torso.up, torsoH * (0.32 + 0.14 * beatPulse))
          .addScaledVector(torso.left, sideSign * Math.max(0.25, shoulderSpan * (0.68 + 0.1 * beatPulse)))
          .addScaledVector(torso.fwd, 0.02 + 0.04 * beatPulse);
        rotateJointToward(person, arm, pElb, elbTarget, 0.62 * wPhraseB);

        person.updateMatrixWorld(true);
        const pHand = relativePos(person, hand);
        const latOff = THREE.MathUtils.lerp(
          Math.max(0.2, shoulderSpan * 0.52),
          Math.max(0.11, shoulderSpan * 0.25),
          beatPulse,
        );
        const upOff = torsoH * THREE.MathUtils.lerp(0.22, 0.64, beatPulse);
        const fwdOff = Math.max(0.24, shoulderSpan * THREE.MathUtils.lerp(0.52, 0.64, beatPulse));
        const fistTarget = torso.hips
          .clone()
          .addScaledVector(torso.up, upOff)
          .addScaledVector(torso.left, sideSign * latOff)
          .addScaledVector(torso.fwd, fwdOff);
        rotateJointToward(person, fore, pHand, fistTarget, THREE.MathUtils.lerp(0.7, 0.96, beatPulse) * wPhraseB);
      }
    }
  }

  if (armR && foreR) {
    clampHumerusAxialTwist(armR, foreR, cache.bindArmR, 40, 58);
  }
  if (armL && foreL) {
    clampHumerusAxialTwist(armL, foreL, cache.bindArmL, 45, 62);
  }

  const wPlanted = windowWeight(t, 1.54, 2.3, 0.06, 0.06);
  if (wPlanted > 0.01) {
    person.updateMatrixWorld(true);
    const thighL = person.getObjectByName("mixamorigLeftUpLeg");
    const toeL = person.getObjectByName("mixamorigLeftToeBase");
    if (thighL && toeL) {
      const pToe = relativePos(person, toeL);
      if (cache.plantedOnsetZ === null) cache.plantedOnsetZ = pToe.z;
      const anchorZ = cache.plantedOnsetZ;
      if (Math.abs(pToe.z - anchorZ) > 0.004) {
        const target = new THREE.Vector3(
          pToe.x,
          pToe.y,
          THREE.MathUtils.lerp(pToe.z, anchorZ, 0.88 * wPlanted),
        );
        rotateJointToward(person, thighL, pToe, target, 0.9);
      }
    }
  }
}

export function hypeFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = HYPE_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const beat = Math.sin(u * Math.PI * 8) ** 2;
  const shootPeak =
    THREE.MathUtils.smoothstep(u, 0.0, 0.08) * (1 - THREE.MathUtils.smoothstep(u, 0.4, 0.5));
  const chestBounce =
    THREE.MathUtils.smoothstep(u, 0.48, 0.56) * (1 - THREE.MathUtils.smoothstep(u, 0.88, 0.96));

  const smile = Math.min(0.92, 0.58 + 0.16 * beat + 0.14 * shootPeak + 0.08 * chestBounce);
  const cheek = smile * 0.58;
  const browUp = Math.min(0.84, 0.2 + 0.22 * beat + 0.3 * shootPeak);

  return {
    mouthSmileLeft: smile,
    mouthSmileRight: Math.min(0.95, smile + 0.05 * shootPeak),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: 0.2 + 0.12 * beat + 0.08 * chestBounce,
    eyeSquintRight: 0.2 + 0.12 * beat + 0.08 * shootPeak,
    jawOpen: Math.min(0.45, 0.1 + 0.14 * beat + 0.18 * shootPeak),
    browInnerUp: browUp * 0.55,
    browOuterUpLeft: browUp * 0.65,
    browOuterUpRight: Math.min(0.88, browUp + 0.15 * shootPeak),
  };
}

export const HYPE_DANCE: FortniteDanceDefinition = {
  id: "hype",
  name: "Hype",
  clipName: "Fortnite_Hype",
  description:
    "Iconic Shoot dance single-leg hop with diagonal right-arm fist pumps transitioning into double-elbow chest bounce",
  loop: true,
  bpm: 143,
  credit: HYPE_CREDIT,
  data: HYPE_DATA,
  clavicleScale: 0.45,
  handTimelineL: HYPE_HAND_TIMELINE_L,
  handTimelineR: HYPE_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 10,
    headPitchMinDeg: 24,
    fullArmTorsoClearance: true,
    thighClearance: true,
    minThighGap: 0.13,
    legClearance: true,
    maxStepDeg: 48,
  },
  polish: hypePolish,
  face: hypeFace,
};

export default HYPE_DANCE;
