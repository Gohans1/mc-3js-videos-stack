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
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";
import { RENEGADE_DATA } from "./renegade-data";

export const RENEGADE_CREDIT: FortniteDanceCredit = {
  title: "Fortnite The Renegade (EID_JustHome)",
  source: "Tanko Fortnite MMD Archive (Motion.vmd -> BVH FK+IK)",
  author: "Epic Games / Tanko Fortnite MMD Archive",
  url: "https://maxmousehoneyselect.blogspot.com/2019/02/vmd-animation.html",
  license:
    "Fortnite / Epic Games game-rip reference (non-commercial reference only; verify IP/commercial clearance before commercial release)",
} as const;

export const RENEGADE_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.2, HAND_POSES.WAVE],
  [0.5, HAND_POSES.OPEN],
  [0.72, HAND_POSES.WAVE],
  [1.12, HAND_POSES.FIST],
  [1.65, HAND_POSES.LOOSE],
  [1.95, HAND_POSES.OPEN],
  [2.45, HAND_POSES.WAVE],
  [2.85, HAND_POSES.OPEN],
  [3.16, HAND_POSES.OPEN],
  [3.28, HAND_POSES.OPEN],
  [3.85, HAND_POSES.FIST],
  [4.35, HAND_POSES.FIST],
  [4.65, HAND_POSES.LOOSE],
  [5.25, HAND_POSES.OPEN],
  [5.6, HAND_POSES.WAVE],
  [6.15, HAND_POSES.WAVE],
  [6.65, HAND_POSES.LOOSE],
  [6.92, HAND_POSES.OPEN],
  [7.12, HAND_POSES.OPEN],
  [7.42, HAND_POSES.JAZZ],
  [7.82, HAND_POSES.OPEN],
  [8.15, HAND_POSES.FIST],
  [8.65, HAND_POSES.LOOSE],
  [9.15, HAND_POSES.OPEN],
  [9.65, HAND_POSES.FIST],
  [10.1, HAND_POSES.FIST],
  [10.65, HAND_POSES.OPEN],
  [11.15, HAND_POSES.FIST],
  [11.55, HAND_POSES.OPEN],
  [12.05, HAND_POSES.LOOSE],
  [12.55, HAND_POSES.LOOSE],
  [12.933, HAND_POSES.LOOSE],
];

export const RENEGADE_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.2, HAND_POSES.LOOSE],
  [0.48, HAND_POSES.OPEN],
  [0.72, HAND_POSES.WAVE],
  [1.12, HAND_POSES.FIST],
  [1.65, HAND_POSES.LOOSE],
  [1.95, HAND_POSES.OPEN],
  [2.45, HAND_POSES.OPEN],
  [2.85, HAND_POSES.OPEN],
  [3.16, HAND_POSES.OPEN],
  [3.28, HAND_POSES.OPEN],
  [3.85, HAND_POSES.FIST],
  [4.35, HAND_POSES.FIST],
  [4.65, HAND_POSES.LOOSE],
  [5.25, HAND_POSES.OPEN],
  [5.6, HAND_POSES.OPEN],
  [6.15, HAND_POSES.LOOSE],
  [6.65, HAND_POSES.LOOSE],
  [6.92, HAND_POSES.OPEN],
  [7.12, HAND_POSES.OPEN],
  [7.42, HAND_POSES.JAZZ],
  [7.82, HAND_POSES.OPEN],
  [8.15, HAND_POSES.LOOSE],
  [8.65, HAND_POSES.FIST],
  [9.15, HAND_POSES.FIST],
  [9.65, HAND_POSES.OPEN],
  [10.1, HAND_POSES.FIST],
  [10.65, HAND_POSES.OPEN],
  [11.15, HAND_POSES.FIST],
  [11.65, HAND_POSES.LOOSE],
  [12.14, HAND_POSES.FIST],
  [12.48, HAND_POSES.FIST],
  [12.65, HAND_POSES.LOOSE],
  [12.933, HAND_POSES.LOOSE],
];

const TIP_SUFFIXES = [
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring2",
  "Ring3",
  "Pinky2",
  "Pinky3",
  "Thumb1",
  "Thumb2",
  "Thumb3",
] as const;

interface RenegadeRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
  bindForeL: THREE.Quaternion;
  bindForeR: THREE.Quaternion;
  prevForeTwistL: number;
  prevForeTwistR: number;
  prevArmTwistL: number;
  prevArmTwistR: number;
}

const renegadeRigCache = new WeakMap<THREE.Object3D, RenegadeRigCache>();

const _mInv = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _vPos = new THREE.Vector3();
const _vScl = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _childAxis = new THREE.Vector3();
const _qDelta = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qTwistInv = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qClamped = new THREE.Quaternion();
const _qComp = new THREE.Quaternion();

const _pHead = new THREE.Vector3();
const _pSkullBot = new THREE.Vector3();
const _pSkullTop = new THREE.Vector3();
const _pCrown = new THREE.Vector3();
const _pFace = new THREE.Vector3();
const _skullSeg = new THREE.Line3();
const _thighSegL = new THREE.Line3();
const _thighSegR = new THREE.Line3();
const _segL = new THREE.Line3();
const _segR = new THREE.Line3();
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _out = new THREE.Vector3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();
const _target = new THREE.Vector3();
const _targetL = new THREE.Vector3();
const _livePt = new THREE.Vector3();
const _pL = new THREE.Vector3();
const _pR = new THREE.Vector3();
const _bestPL = new THREE.Vector3();
const _bestPR = new THREE.Vector3();
const _sep = new THREE.Vector3();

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

function getRenegadeRigCache(person: THREE.Object3D): RenegadeRigCache {
  let cached = renegadeRigCache.get(person);
  if (!cached) {
    cached = {
      bindArmL: extractBindLocalQuat(person, "mixamorigLeftArm"),
      bindArmR: extractBindLocalQuat(person, "mixamorigRightArm"),
      bindForeL: extractBindLocalQuat(person, "mixamorigLeftForeArm"),
      bindForeR: extractBindLocalQuat(person, "mixamorigRightForeArm"),
      prevForeTwistL: 0,
      prevForeTwistR: 0,
      prevArmTwistL: 0,
      prevArmTwistR: 0,
    };
    renegadeRigCache.set(person, cached);
  }
  return cached;
}

function unwrapAngle(rawRad: number, prevRad: number): number {
  let delta = rawRad - prevRad;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return prevRad + delta;
}

function clampAxialTwist(
  bone: THREE.Object3D,
  child: THREE.Object3D,
  transferTarget: THREE.Object3D | null,
  transferChild: THREE.Object3D | null,
  bindLocalQuat: THREE.Quaternion,
  kneeDeg: number,
  maxDeg: number,
  transferRatio: number,
  transferMaxDeg: number,
  prevUnwrapped: number | null,
): number {
  if (child.position.lengthSq() < 1e-6) return prevUnwrapped ?? 0;
  _axis.copy(child.position).normalize();
  _qDelta.copy(bindLocalQuat).invert().multiply(bone.quaternion).normalize();
  if (_qDelta.w < 0) _qDelta.set(-_qDelta.x, -_qDelta.y, -_qDelta.z, -_qDelta.w);

  const proj = _qDelta.x * _axis.x + _qDelta.y * _axis.y + _qDelta.z * _axis.z;
  _qTwist.set(_axis.x * proj, _axis.y * proj, _axis.z * proj, _qDelta.w);
  if (_qTwist.lengthSq() < 1e-10) return 0;
  _qTwist.normalize();
  if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, -_qTwist.y, -_qTwist.z, -_qTwist.w);

  const sinHalf = Math.hypot(_qTwist.x, _qTwist.y, _qTwist.z);
  const dotSign = _qTwist.x * _axis.x + _qTwist.y * _axis.y + _qTwist.z * _axis.z >= 0 ? 1 : -1;
  const rawSigned = dotSign * 2 * Math.atan2(sinHalf, _qTwist.w);
  const unwrapped = prevUnwrapped === null ? rawSigned : unwrapAngle(rawSigned, prevUnwrapped);

  const absTwist = Math.abs(unwrapped);
  const kneeRad = THREE.MathUtils.degToRad(kneeDeg);
  if (absTwist <= kneeRad) return unwrapped;

  const maxRad = THREE.MathUtils.degToRad(maxDeg);
  const span = Math.max(1e-4, maxRad - kneeRad);
  const clampedAbs = kneeRad + span * Math.tanh((absTwist - kneeRad) / span);
  const sign = unwrapped >= 0 ? 1 : -1;
  const clampedSigned = sign * clampedAbs;

  _qTwistInv.copy(_qTwist).invert();
  _qSwing.copy(_qDelta).multiply(_qTwistInv).normalize();
  _qClamped.setFromAxisAngle(_axis, clampedSigned);
  bone.quaternion.copy(bindLocalQuat).multiply(_qSwing).multiply(_qClamped).normalize();

  if (transferTarget && transferChild && transferChild.position.lengthSq() > 1e-6 && transferRatio > 0) {
    const excessAbs = absTwist - clampedAbs;
    const transferAbs = Math.min(THREE.MathUtils.degToRad(transferMaxDeg), excessAbs * transferRatio);
    if (transferAbs > 1e-4) {
      _childAxis.copy(transferChild.position).normalize();
      _qComp.setFromAxisAngle(_childAxis, sign * transferAbs);
      transferTarget.quaternion.multiply(_qComp).normalize();
    }
  }

  return unwrapped;
}

function clampRenegadeArmTwists(person: THREE.Object3D, frame: number, updateUnwrap: boolean) {
  const cache = getRenegadeRigCache(person);
  const armL = person.getObjectByName("mixamorigLeftArm");
  const foreL = person.getObjectByName("mixamorigLeftForeArm");
  const handL = person.getObjectByName("mixamorigLeftHand");
  const midL = person.getObjectByName("mixamorigLeftHandMiddle1");
  const armR = person.getObjectByName("mixamorigRightArm");
  const foreR = person.getObjectByName("mixamorigRightForeArm");
  const handR = person.getObjectByName("mixamorigRightHand");
  const midR = person.getObjectByName("mixamorigRightHandMiddle1");

  if (armL && foreL) {
    const nextArmL = clampAxialTwist(
      armL,
      foreL,
      foreL,
      handL ?? null,
      cache.bindArmL,
      48,
      70,
      0.35,
      18,
      frame === 0 && updateUnwrap ? null : cache.prevArmTwistL,
    );
    if (updateUnwrap) cache.prevArmTwistL = nextArmL;
  }
  if (armR && foreR) {
    const nextArmR = clampAxialTwist(
      armR,
      foreR,
      foreR,
      handR ?? null,
      cache.bindArmR,
      48,
      70,
      0.35,
      18,
      frame === 0 && updateUnwrap ? null : cache.prevArmTwistR,
    );
    if (updateUnwrap) cache.prevArmTwistR = nextArmR;
  }
  if (foreL && handL) {
    const nextForeL = clampAxialTwist(
      foreL,
      handL,
      handL,
      midL ?? null,
      cache.bindForeL,
      52,
      82,
      0.22,
      20,
      frame === 0 && updateUnwrap ? null : cache.prevForeTwistL,
    );
    if (updateUnwrap) cache.prevForeTwistL = nextForeL;
  }
  if (foreR && handR) {
    const nextForeR = clampAxialTwist(
      foreR,
      handR,
      handR,
      midR ?? null,
      cache.bindForeR,
      52,
      82,
      0.22,
      20,
      frame === 0 && updateUnwrap ? null : cache.prevForeTwistR,
    );
    if (updateUnwrap) cache.prevForeTwistR = nextForeR;
  }
}

export function renegadePolish(ctx: ChoreographyPolishContext) {
  const { person, t, frame } = ctx;
  clampRenegadeArmTwists(person, frame, true);

  const wCross1 = windowWeight(t, 2.86, 3.16, 0.05, 0.05);
  if (wCross1 > 0.01) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;
    const armL = person.getObjectByName("mixamorigLeftArm");
    const armR = person.getObjectByName("mixamorigRightArm");
    const handL = person.getObjectByName("mixamorigLeftHand");
    const handR = person.getObjectByName("mixamorigRightHand");
    if (armL && armR && handL && handR) {
      for (const [arm, hand] of [
        [armL, handL],
        [armR, handR],
      ] as const) {
        relativePos(person, hand, _pt);
        const fwd = _diff.subVectors(_pt, torso.spine2).dot(torso.fwd);
        if (fwd < 0.24) {
          _target.copy(_pt).addScaledVector(torso.fwd, (0.26 - fwd) * wCross1);
          rotateJointToward(person, arm, _pt, _target, 0.75);
        }
      }
    }
  }

  const wSlide = windowWeight(t, 12.64, 12.92, 0.08, 0.06);
  if (wSlide > 0.01) {
    person.updateMatrixWorld(true);
    const thighR = person.getObjectByName("mixamorigRightUpLeg");
    const toeR = person.getObjectByName("mixamorigRightToeBase");
    const hips = person.getObjectByName("mixamorigHips");
    if (thighR && toeR && hips) {
      relativePos(person, toeR, _pt);
      relativePos(person, hips, _pA);
      const targetZ = _pA.z + ctx.hipSpan * 0.52;
      if (_pt.z < targetZ) {
        _target.set(_pt.x, _pt.y, THREE.MathUtils.lerp(_pt.z, targetZ, wSlide));
        rotateJointToward(person, thighR, _pt, _target, 0.9);
      }
    }
  }
}

export function renegadeAntiClip(ctx: AntiClipContext) {
  const { person, shoulderSpan, hipSpan, t, frame } = ctx;
  const minHeadDist = Math.max(0.142, shoulderSpan * 0.34);
  const minCrownDist = Math.max(0.136, shoulderSpan * 0.32);
  const minFaceDist = Math.max(0.118, shoulderSpan * 0.28);
  const minThighDist = Math.max(0.128, hipSpan * 0.72);
  const minForearmGap = 0.082;
  const minTipOppForeGap = 0.064;
  const minOppHandTipGap = 0.044;

  const head = person.getObjectByName("mixamorigHead");
  const thighL = person.getObjectByName("mixamorigLeftUpLeg");
  const legL = person.getObjectByName("mixamorigLeftLeg");
  const thighR = person.getObjectByName("mixamorigRightUpLeg");
  const legR = person.getObjectByName("mixamorigRightLeg");
  const armL = person.getObjectByName("mixamorigLeftArm");
  const foreL = person.getObjectByName("mixamorigLeftForeArm");
  const handL = person.getObjectByName("mixamorigLeftHand");
  const armR = person.getObjectByName("mixamorigRightArm");
  const foreR = person.getObjectByName("mixamorigRightForeArm");
  const handR = person.getObjectByName("mixamorigRightHand");
  if (!head) return;

  const gatherProbes = (side: "Left" | "Right", hand: THREE.Object3D) => {
    const out: THREE.Object3D[] = [hand];
    for (const suf of TIP_SUFFIXES) {
      const b = person.getObjectByName(`mixamorig${side}Hand${suf}`);
      if (b) out.push(b);
    }
    return out;
  };

  const sideRigs = (["Left", "Right"] as const)
    .map((side) => {
      const arm = side === "Left" ? armL : armR;
      const forearm = side === "Left" ? foreL : foreR;
      const hand = side === "Left" ? handL : handR;
      if (!arm || !forearm || !hand) return null;
      return {
        side,
        ownSign: side === "Left" ? 1 : -1,
        arm,
        forearm,
        hand,
        probes: gatherProbes(side, hand),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const leftProbes = sideRigs.find((r) => r.side === "Left")?.probes ?? [];
  const rightProbes = sideRigs.find((r) => r.side === "Right")?.probes ?? [];
  const leftPosCache = leftProbes.map(() => new THREE.Vector3());
  const rightPosCache = rightProbes.map(() => new THREE.Vector3());
  const thighSegs: THREE.Line3[] = [];
  const wCross = Math.max(
    windowWeight(t, 2.75, 3.26, 0.06, 0.06),
    windowWeight(t, 6.84, 7.2, 0.06, 0.06),
    windowWeight(t, 10.02, 10.48, 0.06, 0.06),
  );

  for (let iter = 0; iter < 12; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    relativePos(person, head, _pHead);
    _pSkullBot.copy(_pHead).addScaledVector(torso.up, 0.02);
    _pSkullTop.copy(_pHead).addScaledVector(torso.up, 0.17);
    _skullSeg.set(_pSkullBot, _pSkullTop);
    _pCrown.copy(_pHead).addScaledVector(torso.up, 0.135);
    _pFace.copy(_pHead).addScaledVector(torso.up, 0.04).addScaledVector(torso.fwd, 0.08);

    thighSegs.length = 0;
    if (thighL && legL) {
      relativePos(person, thighL, _pA);
      relativePos(person, legL, _pB);
      _thighSegL.set(_pA, _pB);
      thighSegs.push(_thighSegL);
    }
    if (thighR && legR) {
      relativePos(person, thighR, _pA);
      relativePos(person, legR, _pB);
      _thighSegR.set(_pA, _pB);
      thighSegs.push(_thighSegR);
    }

    let moved = false;

    for (const rig of sideRigs) {
      const { ownSign, arm, forearm, probes } = rig;

      let worstHeadNeed = 0;
      let worstHeadBone: THREE.Object3D | null = null;

      for (const bone of probes) {
        relativePos(person, bone, _pt);

        const dHead = _pt.distanceTo(_pHead);
        if (dHead < minHeadDist) {
          const need = minHeadDist - dHead;
          if (need > worstHeadNeed) {
            worstHeadNeed = need;
            worstHeadBone = bone;
            _worstPt.copy(_pt);
            _out.subVectors(_pt, _pHead);
            if (_out.lengthSq() < 1e-6) _out.copy(torso.left).multiplyScalar(ownSign);
            else _out.normalize();
            _worstPush
              .copy(_out)
              .addScaledVector(torso.fwd, 0.45)
              .addScaledVector(torso.left, ownSign * 0.45)
              .normalize();
          }
        }

        _skullSeg.closestPointToPoint(_pt, true, _closest);
        const dSkull = _pt.distanceTo(_closest);
        if (dSkull < minCrownDist) {
          const need = minCrownDist - dSkull;
          if (need > worstHeadNeed) {
            worstHeadNeed = need;
            worstHeadBone = bone;
            _worstPt.copy(_pt);
            _out.subVectors(_pt, _closest);
            if (_out.lengthSq() < 1e-6) _out.copy(torso.left).multiplyScalar(ownSign);
            else _out.normalize();
            _worstPush
              .copy(_out)
              .addScaledVector(torso.left, ownSign * 0.5)
              .addScaledVector(torso.up, 0.35)
              .addScaledVector(torso.fwd, 0.3)
              .normalize();
          }
        }

        const dCrown = _pt.distanceTo(_pCrown);
        if (dCrown < minCrownDist) {
          const need = minCrownDist - dCrown;
          if (need > worstHeadNeed) {
            worstHeadNeed = need;
            worstHeadBone = bone;
            _worstPt.copy(_pt);
            _out.subVectors(_pt, _pCrown);
            if (_out.lengthSq() < 1e-6) _out.copy(torso.up);
            else _out.normalize();
            _worstPush
              .copy(_out)
              .addScaledVector(torso.up, 0.45)
              .addScaledVector(torso.left, ownSign * 0.5)
              .normalize();
          }
        }

        const dFace = _pt.distanceTo(_pFace);
        if (dFace < minFaceDist) {
          const need = minFaceDist - dFace;
          if (need > worstHeadNeed) {
            worstHeadNeed = need;
            worstHeadBone = bone;
            _worstPt.copy(_pt);
            _out.subVectors(_pt, _pFace);
            if (_out.lengthSq() < 1e-6) _out.copy(torso.fwd);
            else _out.normalize();
            _worstPush
              .copy(_out)
              .addScaledVector(torso.fwd, 0.65)
              .addScaledVector(torso.left, ownSign * 0.35)
              .normalize();
          }
        }
      }

      if (worstHeadNeed > 0.0015 && worstHeadBone) {
        const ramp = Math.min(1, worstHeadNeed / 0.016);
        _target.copy(_worstPt).addScaledVector(_worstPush, worstHeadNeed + 0.008 * ramp);
        rotateJointToward(person, arm, _worstPt, _target, 0.72 * ramp);
        person.updateMatrixWorld(true);
        relativePos(person, worstHeadBone, _livePt);
        rotateJointToward(person, forearm, _livePt, _target, 0.36 * ramp);
        moved = true;
      }

      let worstThighNeed = 0;
      let worstThighBone: THREE.Object3D | null = null;
      for (const bone of probes) {
        relativePos(person, bone, _pt);
        for (const seg of thighSegs) {
          seg.closestPointToPoint(_pt, true, _closest);
          const d = _pt.distanceTo(_closest);
          if (d < minThighDist) {
            const need = minThighDist - d;
            if (need > worstThighNeed) {
              worstThighNeed = need;
              worstThighBone = bone;
              _worstPt.copy(_pt);
              _out.subVectors(_pt, _closest);
              if (_out.lengthSq() < 1e-6) _out.copy(torso.left).multiplyScalar(ownSign);
              else _out.normalize();
              _worstPush
                .copy(_out)
                .addScaledVector(torso.left, ownSign * 0.72)
                .addScaledVector(torso.fwd, 0.38)
                .addScaledVector(torso.up, 0.25)
                .normalize();
            }
          }
        }
      }

      if (worstThighNeed > 0.0015 && worstThighBone) {
        const ramp = Math.min(1, worstThighNeed / 0.016);
        _target.copy(_worstPt).addScaledVector(_worstPush, worstThighNeed + 0.008 * ramp);
        rotateJointToward(person, arm, _worstPt, _target, 0.75 * ramp);
        person.updateMatrixWorld(true);
        relativePos(person, worstThighBone, _livePt);
        rotateJointToward(person, forearm, _livePt, _target, 0.45 * ramp);
        moved = true;
      }
    }

    if (armL && foreL && handL && armR && foreR && handR) {
      person.updateMatrixWorld(true);
      relativePos(person, foreL, _pA);
      relativePos(person, handL, _pB);
      _segL.set(_pA, _pB);
      relativePos(person, foreR, _pA);
      relativePos(person, handR, _pB);
      _segR.set(_pA, _pB);

      for (let i = 0; i < leftProbes.length; i++) {
        relativePos(person, leftProbes[i]!, leftPosCache[i]!);
      }
      for (let i = 0; i < rightProbes.length; i++) {
        relativePos(person, rightProbes[i]!, rightPosCache[i]!);
      }

      let worstNeed = 0;
      let worstKind: "fore" | "lTipRFore" | "rTipLFore" | "tipTip" = "fore";

      for (let i = 0; i <= 6; i++) {
        _segR.at(i / 6, _pR);
        _segL.closestPointToPoint(_pR, true, _pL);
        const d = _pR.distanceTo(_pL);
        if (d < minForearmGap) {
          const need = minForearmGap - d;
          if (need > worstNeed) {
            worstNeed = need;
            _bestPL.copy(_pL);
            _bestPR.copy(_pR);
            worstKind = "fore";
          }
        }
      }

      for (let i = 0; i < leftPosCache.length; i++) {
        const pl = leftPosCache[i]!;
        _segR.closestPointToPoint(pl, true, _pR);
        const d = pl.distanceTo(_pR);
        if (d < minTipOppForeGap) {
          const need = minTipOppForeGap - d;
          if (need > worstNeed) {
            worstNeed = need;
            _bestPL.copy(pl);
            _bestPR.copy(_pR);
            worstKind = "lTipRFore";
          }
        }
      }

      for (let i = 0; i < rightPosCache.length; i++) {
        const pr = rightPosCache[i]!;
        _segL.closestPointToPoint(pr, true, _pL);
        const d = pr.distanceTo(_pL);
        if (d < minTipOppForeGap) {
          const need = minTipOppForeGap - d;
          if (need > worstNeed) {
            worstNeed = need;
            _bestPL.copy(_pL);
            _bestPR.copy(pr);
            worstKind = "rTipLFore";
          }
        }
      }

      for (let i = 0; i < leftPosCache.length; i++) {
        const pl = leftPosCache[i]!;
        for (let j = 0; j < rightPosCache.length; j++) {
          const pr = rightPosCache[j]!;
          const d = pl.distanceTo(pr);
          if (d < minOppHandTipGap) {
            const need = minOppHandTipGap - d;
            if (need > worstNeed) {
              worstNeed = need;
              _bestPL.copy(pl);
              _bestPR.copy(pr);
              worstKind = "tipTip";
            }
          }
        }
      }

      if (worstNeed > 0.0015) {
        const ramp = Math.min(1, worstNeed / 0.012);
        const step = worstNeed + 0.008 * ramp;
        _sep.subVectors(_bestPL, _bestPR);
        if (_sep.lengthSq() < 1e-6) {
          _sep.copy(torso.fwd).multiplyScalar(0.8).addScaledVector(torso.left, 0.6).normalize();
        } else {
          _sep.normalize();
        }

        if (wCross > 0.05) {
          _sep
            .multiplyScalar(1 - 0.72 * wCross)
            .addScaledVector(torso.fwd, 0.92 * wCross)
            .addScaledVector(torso.up, 0.22 * wCross)
            .normalize();
          _targetL.copy(_bestPL).addScaledVector(_sep, step * 0.95);
          _out
            .copy(torso.left)
            .multiplyScalar(-0.78)
            .addScaledVector(torso.up, -0.35)
            .normalize();
          _target.copy(_bestPR).addScaledVector(_out, step * 0.28);
          rotateJointToward(person, armL, _bestPL, _targetL, 0.85 * ramp);
          person.updateMatrixWorld(true);
          rotateJointToward(person, foreL, _bestPL, _targetL, 0.45 * ramp);
          rotateJointToward(person, armR, _bestPR, _target, 0.45 * ramp);
          if (worstKind === "rTipLFore" || worstKind === "tipTip") {
            person.updateMatrixWorld(true);
            rotateJointToward(person, foreR, _bestPR, _target, 0.35 * ramp);
          }
        } else {
          if (worstKind === "tipTip") {
            _sep.addScaledVector(torso.left, 0.5).normalize();
          }
          const wL = worstKind === "rTipLFore" ? 0.55 : 0.62;
          const wR = 1 - wL;
          _targetL.copy(_bestPL).addScaledVector(_sep, step * wL);
          _target.copy(_bestPR).addScaledVector(_sep, -step * wR);

          rotateJointToward(person, armL, _bestPL, _targetL, 0.82 * ramp);
          if (worstKind === "lTipRFore" || worstKind === "tipTip") {
            person.updateMatrixWorld(true);
            rotateJointToward(person, foreL, _bestPL, _targetL, 0.42 * ramp);
          }
          rotateJointToward(person, armR, _bestPR, _target, 0.82 * ramp);
          if (worstKind === "rTipLFore" || worstKind === "tipTip") {
            person.updateMatrixWorld(true);
            rotateJointToward(person, foreR, _bestPR, _target, 0.42 * ramp);
          }
        }
        solveFullArmTorsoClearance(person, "Left", {
          shoulderSpan,
          hipSpan,
          extraFrontOffset: wCross * 0.025,
          iterations: 4,
        });
        solveFullArmTorsoClearance(person, "Right", {
          shoulderSpan,
          hipSpan,
          iterations: 4,
        });
        moved = true;
      }
    }

    if (!moved) break;
  }

  clampRenegadeArmTwists(person, frame, false);
}

export function renegadeFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = RENEGADE_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const d = Math.abs(u - center);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };

  const beat = Math.max(0, Math.sin(u * Math.PI * 29)) ** 2;
  const crossHit = pulse(0.235, 0.055);
  const highV = pulse(0.585, 0.065);
  const dabCross = pulse(0.75, 0.06);
  const pointHit = pulse(0.95, 0.05);

  const smile = Math.min(
    0.9,
    0.52 + 0.14 * beat + 0.22 * crossHit + 0.24 * highV + 0.18 * pointHit,
  );
  const cheek = smile * 0.56;
  const browUp = Math.min(
    0.78,
    0.16 + 0.18 * beat + 0.28 * crossHit + 0.34 * highV + 0.36 * pointHit,
  );
  const smirk = 0.18 * dabCross + 0.16 * pointHit;

  return {
    mouthSmileLeft: Math.max(0, smile - smirk * 0.3),
    mouthSmileRight: Math.min(0.94, smile + smirk),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: 0.18 + 0.14 * crossHit + 0.16 * dabCross,
    eyeSquintRight: 0.18 + 0.14 * crossHit + 0.1 * highV,
    jawOpen: Math.min(0.42, 0.07 + 0.08 * beat + 0.2 * highV + 0.14 * crossHit),
    browInnerUp: browUp * 0.55,
    browOuterUpLeft: browUp * 0.65,
    browOuterUpRight: Math.min(0.84, browUp + 0.2 * pointHit),
  };
}

export const RENEGADE_DANCE: FortniteDanceDefinition = {
  id: "renegade",
  name: "The Renegade",
  clipName: "Fortnite_Renegade",
  description:
    "Iconic viral TikTok-style combo with ear-frame waves, chest cross, woah hits, high-V overhead drop, forearm cross, and point",
  loop: true,
  bpm: 135,
  credit: RENEGADE_CREDIT,
  data: RENEGADE_DATA,
  clavicleScale: 0.45,
  handTimelineL: RENEGADE_HAND_TIMELINE_L,
  handTimelineR: RENEGADE_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    headPitchMinDeg: 15,
    fullArmTorsoClearance: true,
    legClearance: true,
    maxStepDeg: 44,
    crossedArms: [
      { start: 2.86, end: 3.16, frontSide: "Left", fadeIn: 0.04, fadeOut: 0.04 },
      { start: 6.92, end: 7.12, frontSide: "Left", fadeIn: 0.05, fadeOut: 0.05 },
      { start: 10.1, end: 10.4, frontSide: "Left", fadeIn: 0.05, fadeOut: 0.05 },
    ],
  },
  polish: renegadePolish,
  antiClip: renegadeAntiClip,
  face: renegadeFace,
};

export default RENEGADE_DANCE;
