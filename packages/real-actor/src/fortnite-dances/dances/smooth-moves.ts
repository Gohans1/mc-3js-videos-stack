import * as THREE from "three";

import { HAND_POSES, relativePos } from "../hands";
import { computeTorsoFrame, rotateJointToward, solveFullArmTorsoClearance } from "../solvers";
import type {
  AntiClipContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";
import { SMOOTH_MOVES_DATA } from "./smooth-moves-data";

export const SMOOTH_MOVES_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Smooth Moves",
  source: "Fortnite IKONIK Agent With Smooth Moves Emote",
  author: "AstroNatee",
  url: "https://sketchfab.com/3d-models/fortnite-ikonik-agent-with-smooth-moves-emote-e1ba354fcf914b6ea11b65543227dbaa",
  license: "CC-BY-4.0",
} as const;

export const SMOOTH_MOVES_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.JAZZ],
  [0.84, HAND_POSES.OPEN],
  [1.16, HAND_POSES.FIST],
  [2.44, HAND_POSES.FIST],
  [2.72, HAND_POSES.WAVE],
  [3.48, HAND_POSES.JAZZ],
  [4.32, HAND_POSES.OPEN],
  [4.68, HAND_POSES.FIST],
  [5.32, HAND_POSES.JAZZ],
  [6.12, HAND_POSES.OPEN],
  [6.72, HAND_POSES.TUCK],
  [7.12, HAND_POSES.WAVE],
  [7.68, HAND_POSES.OPEN],
  [8.0, HAND_POSES.FIST],
  [9.24, HAND_POSES.FIST],
  [9.48, HAND_POSES.JAZZ],
  [9.6, HAND_POSES.JAZZ],
];

export const SMOOTH_MOVES_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.JAZZ],
  [0.84, HAND_POSES.OPEN],
  [1.16, HAND_POSES.FIST],
  [2.12, HAND_POSES.FIST],
  [2.4, HAND_POSES.WAVE],
  [3.4, HAND_POSES.OPEN],
  [3.88, HAND_POSES.GUNS],
  [4.32, HAND_POSES.OPEN],
  [4.68, HAND_POSES.FIST],
  [5.32, HAND_POSES.JAZZ],
  [6.08, HAND_POSES.LOOSE],
  [6.36, HAND_POSES.FIST],
  [9.24, HAND_POSES.FIST],
  [9.56, HAND_POSES.JAZZ],
  [9.6, HAND_POSES.JAZZ],
];

const HAND_PROBE_SUFFIXES = [
  "",
  "Thumb1",
  "Thumb2",
  "Thumb3",
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring3",
  "Pinky3",
] as const;

interface SmoothRigCache {
  bindArmL: THREE.Quaternion;
  bindArmR: THREE.Quaternion;
}

const rigCache = new WeakMap<THREE.Object3D, SmoothRigCache>();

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

const _headPos = new THREE.Vector3();
const _spine2Pos = new THREE.Vector3();
const _skullUp = new THREE.Vector3();
const _skullTop = new THREE.Vector3();
const _skullSeg = new THREE.Line3();
const _thighSegL = new THREE.Line3();
const _thighSegR = new THREE.Line3();
const _foreSegL = new THREE.Line3();
const _foreSegR = new THREE.Line3();
const _pEl = new THREE.Vector3();
const _pHa = new THREE.Vector3();
const _pMidFore = new THREE.Vector3();
const _probePt = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _out = new THREE.Vector3();
const _sideOut = new THREE.Vector3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();
const _target = new THREE.Vector3();
const _livePt = new THREE.Vector3();
const _bestPL = new THREE.Vector3();
const _bestPR = new THREE.Vector3();
const _pL = new THREE.Vector3();
const _pR = new THREE.Vector3();
const _pushL = new THREE.Vector3();
const _pushR = new THREE.Vector3();
const _tL = new THREE.Vector3();
const _tR = new THREE.Vector3();
const _hPos = new THREE.Vector3();
const _hTarget = new THREE.Vector3();

const _leftTipPts: THREE.Vector3[] = Array.from(
  { length: HAND_PROBE_SUFFIXES.length },
  () => new THREE.Vector3(),
);
const _rightTipPts: THREE.Vector3[] = Array.from(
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

function getRigCache(person: THREE.Object3D): SmoothRigCache {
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
  _qClampedTwist.setFromAxisAngle(_axis, sign * clampedAbs);
  arm.quaternion.copy(bindLocalQuat).multiply(_qSwing).multiply(_qClampedTwist).normalize();
}

export function smoothMovesFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = SMOOTH_MOVES_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const raw = Math.abs(u - center);
    const d = Math.min(raw, 1 - raw);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const groove = Math.sin(u * Math.PI * 16) ** 2;
  const hairWave = pulse(0.285, 0.08);
  const vPose = pulse(0.5, 0.07);
  const spinHit = pulse(0.715, 0.08);
  const jumpPop = pulse(0.835, 0.05);

  const smile = Math.min(0.84, 0.42 + 0.1 * groove + 0.24 * vPose + 0.2 * jumpPop + 0.1 * hairWave);
  const smirkR = 0.14 * hairWave + 0.12 * spinHit;
  const cheek = smile * 0.52;
  const browUp = 0.12 + 0.16 * groove + 0.28 * vPose + 0.24 * jumpPop;

  return {
    mouthSmileLeft: Math.max(0, smile - smirkR * 0.35),
    mouthSmileRight: Math.min(0.9, smile + smirkR),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: 0.16 + 0.12 * vPose + 0.1 * spinHit,
    eyeSquintRight: 0.16 + 0.12 * vPose + 0.1 * spinHit,
    jawOpen: 0.04 + 0.06 * groove + 0.16 * vPose + 0.14 * jumpPop,
    browInnerUp: browUp * 0.45,
    browOuterUpLeft: browUp * 0.6,
    browOuterUpRight: Math.min(0.82, browUp * 0.65 + 0.15 * hairWave),
  };
}

export function smoothMovesAntiClip(ctx: AntiClipContext) {
  const { person, hipSpan, shoulderSpan } = ctx;
  const minThighGap = Math.max(0.138, hipSpan * 0.74);
  const minForearmGap = 0.096;
  const minTipOppForeGap = 0.068;
  const minTipOppTipGap = 0.068;
  const minSkullGap = 0.155;
  const skullSoftMargin = 0.028;

  const cache = getRigCache(person);
  const head = person.getObjectByName("mixamorigHead");
  const spine2 = person.getObjectByName("mixamorigSpine2");
  const thighL = person.getObjectByName("mixamorigLeftUpLeg");
  const kneeL = person.getObjectByName("mixamorigLeftLeg");
  const thighR = person.getObjectByName("mixamorigRightUpLeg");
  const kneeR = person.getObjectByName("mixamorigRightLeg");

  const sides = (["Left", "Right"] as const).map((side) => {
    const arm = person.getObjectByName(`mixamorig${side}Arm`);
    const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
    const hand = person.getObjectByName(`mixamorig${side}Hand`);
    const mid2 = person.getObjectByName(`mixamorig${side}HandMiddle2`) ?? hand;
    const bindQ = side === "Left" ? cache.bindArmL : cache.bindArmR;
    const tipBones: THREE.Object3D[] = [];
    for (const suffix of HAND_PROBE_SUFFIXES) {
      const b = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
      if (b) tipBones.push(b);
    }
    return { side, ownSign: side === "Left" ? 1 : -1, arm, forearm, hand, mid2, bindQ, tipBones };
  });

  const leftRig = sides[0]!;
  const rightRig = sides[1]!;
  let touchedAny = false;

  for (let iter = 0; iter < 8; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    if (head && spine2) {
      relativePos(person, head, _headPos);
      relativePos(person, spine2, _spine2Pos);
      _skullUp.subVectors(_headPos, _spine2Pos).normalize();
      _skullTop.copy(_headPos).addScaledVector(_skullUp, 0.23);
      _skullSeg.set(_headPos, _skullTop);
    } else {
      _skullTop.copy(torso.head).addScaledVector(torso.up, 0.23);
      _skullSeg.set(torso.head, _skullTop);
    }

    const thighCount = (thighL && kneeL ? 1 : 0) + (thighR && kneeR ? 2 : 0);
    if (thighL && kneeL) {
      relativePos(person, thighL, _thighSegL.start);
      relativePos(person, kneeL, _thighSegL.end);
    }
    if (thighR && kneeR) {
      relativePos(person, thighR, _thighSegR.start);
      relativePos(person, kneeR, _thighSegR.end);
    }

    let moved = false;

    for (const rig of sides) {
      const { arm, forearm, hand, bindQ, tipBones, ownSign } = rig;
      if (!arm || !forearm || !hand) continue;

      relativePos(person, forearm, _pEl);
      relativePos(person, hand, _pHa);
      _pMidFore.copy(_pEl).lerp(_pHa, 0.55);

      const hit: {
        pushAmt: number;
        kind: "head" | "thigh";
        bone: THREE.Object3D | null;
      } = { pushAmt: 0, kind: "head", bone: null };

      const checkHeadAndThigh = (pt: THREE.Vector3, bone: THREE.Object3D | null) => {
        _skullSeg.closestPointToPoint(pt, true, _closest);
        _diff.subVectors(pt, _closest);
        let d = _diff.length();
        if (d < minSkullGap + skullSoftMargin) {
          const pen = Math.max(0, minSkullGap - d);
          const soft = THREE.MathUtils.smoothstep(
            minSkullGap + skullSoftMargin - d,
            0,
            skullSoftMargin,
          );
          const pushAmt = pen + soft * 0.008;
          if (pushAmt > hit.pushAmt) {
            hit.pushAmt = pushAmt;
            _worstPt.copy(pt);
            hit.kind = "head";
            hit.bone = bone;
            if (d > 1e-4) _out.copy(_diff).divideScalar(d);
            else _out.copy(torso.left).multiplyScalar(ownSign);
            _worstPush
              .copy(_out)
              .multiplyScalar(0.55)
              .addScaledVector(torso.left, ownSign * 0.65)
              .addScaledVector(torso.fwd, 0.28)
              .addScaledVector(torso.up, 0.25)
              .normalize();
          }
        }

        if (thighCount & 1) {
          _thighSegL.closestPointToPoint(pt, true, _closest);
          _diff.subVectors(pt, _closest);
          d = _diff.length();
          if (d < minThighGap) {
            const need = minThighGap - d;
            if (need > hit.pushAmt) {
              hit.pushAmt = need;
              _worstPt.copy(pt);
              hit.kind = "thigh";
              hit.bone = bone;
              _sideOut
                .copy(torso.left)
                .multiplyScalar(ownSign * 0.9)
                .addScaledVector(torso.fwd, 0.35);
              if (d > 1e-4) {
                _worstPush
                  .copy(_diff)
                  .divideScalar(d)
                  .multiplyScalar(0.45)
                  .add(_sideOut)
                  .normalize();
              } else {
                _worstPush.copy(_sideOut).normalize();
              }
            }
          }
        }

        if (thighCount & 2) {
          _thighSegR.closestPointToPoint(pt, true, _closest);
          _diff.subVectors(pt, _closest);
          d = _diff.length();
          if (d < minThighGap) {
            const need = minThighGap - d;
            if (need > hit.pushAmt) {
              hit.pushAmt = need;
              _worstPt.copy(pt);
              hit.kind = "thigh";
              hit.bone = bone;
              _sideOut
                .copy(torso.left)
                .multiplyScalar(ownSign * 0.9)
                .addScaledVector(torso.fwd, 0.35);
              if (d > 1e-4) {
                _worstPush
                  .copy(_diff)
                  .divideScalar(d)
                  .multiplyScalar(0.45)
                  .add(_sideOut)
                  .normalize();
              } else {
                _worstPush.copy(_sideOut).normalize();
              }
            }
          }
        }
      };

      for (const bone of tipBones) {
        relativePos(person, bone, _probePt);
        checkHeadAndThigh(_probePt, bone);
      }
      checkHeadAndThigh(_pMidFore, null);

      if (hit.pushAmt > 0.002) {
        const ramp = Math.min(1, hit.pushAmt / 0.02);
        const stepLen = hit.kind === "head" ? hit.pushAmt + 0.004 : hit.pushAmt + 0.006;
        _target.copy(_worstPt).addScaledVector(_worstPush, stepLen);
        rotateJointToward(person, arm, _worstPt, _target, (hit.kind === "head" ? 0.68 : 0.85) * ramp);
        clampHumerusAxialTwist(arm, forearm, bindQ, 55, 76);
        if (hit.kind === "thigh" || hit.bone !== null) {
          person.updateMatrixWorld(true);
          if (hit.bone) {
            relativePos(person, hit.bone, _livePt);
          } else {
            relativePos(person, forearm, _pEl);
            relativePos(person, hand, _pHa);
            _livePt.copy(_pEl).lerp(_pHa, 0.55);
          }
          rotateJointToward(
            person,
            forearm,
            _livePt,
            _target,
            (hit.kind === "head" ? 0.52 : 0.35) * ramp,
          );
        }
        moved = true;
        touchedAny = true;
      }
    }

    person.updateMatrixWorld(true);
    if (
      leftRig.arm &&
      leftRig.forearm &&
      leftRig.mid2 &&
      rightRig.arm &&
      rightRig.forearm &&
      rightRig.mid2
    ) {
      relativePos(person, leftRig.forearm, _foreSegL.start);
      relativePos(person, leftRig.mid2, _foreSegL.end);
      relativePos(person, rightRig.forearm, _foreSegR.start);
      relativePos(person, rightRig.mid2, _foreSegR.end);

      let worstCrossNeed = 0;
      let isTipPair = false;

      for (let i = 0; i <= 6; i++) {
        _foreSegR.at(i / 6, _pR);
        _foreSegL.closestPointToPoint(_pR, true, _pL);
        const d = _pR.distanceTo(_pL);
        if (d < minForearmGap) {
          const need = minForearmGap - d;
          if (need > worstCrossNeed) {
            worstCrossNeed = need;
            _bestPL.copy(_pL);
            _bestPR.copy(_pR);
            isTipPair = false;
          }
        }
      }

      const nL = leftRig.tipBones.length;
      const nR = rightRig.tipBones.length;
      for (let i = 0; i < nL; i++) {
        relativePos(person, leftRig.tipBones[i]!, _leftTipPts[i]!);
      }
      for (let j = 0; j < nR; j++) {
        relativePos(person, rightRig.tipBones[j]!, _rightTipPts[j]!);
      }

      for (let i = 0; i < nL; i++) {
        const lp = _leftTipPts[i]!;
        _foreSegR.closestPointToPoint(lp, true, _pR);
        const d = lp.distanceTo(_pR);
        if (d < minTipOppForeGap) {
          const need = minTipOppForeGap - d;
          if (need > worstCrossNeed) {
            worstCrossNeed = need;
            _bestPL.copy(lp);
            _bestPR.copy(_pR);
            isTipPair = true;
          }
        }
      }

      for (let j = 0; j < nR; j++) {
        const rp = _rightTipPts[j]!;
        _foreSegL.closestPointToPoint(rp, true, _pL);
        const d = rp.distanceTo(_pL);
        if (d < minTipOppForeGap) {
          const need = minTipOppForeGap - d;
          if (need > worstCrossNeed) {
            worstCrossNeed = need;
            _bestPL.copy(_pL);
            _bestPR.copy(rp);
            isTipPair = true;
          }
        }
      }

      for (let i = 0; i < nL; i++) {
        const lp = _leftTipPts[i]!;
        for (let j = 0; j < nR; j++) {
          const rp = _rightTipPts[j]!;
          const d = lp.distanceTo(rp);
          if (d < minTipOppTipGap) {
            const need = minTipOppTipGap - d;
            if (need > worstCrossNeed) {
              worstCrossNeed = need;
              _bestPL.copy(lp);
              _bestPR.copy(rp);
              isTipPair = true;
            }
          }
        }
      }

      if (worstCrossNeed > 0.002) {
        const need = worstCrossNeed + 0.008;
        const ramp = Math.min(1, worstCrossNeed / 0.015);
        if (isTipPair) {
          _diff.subVectors(_bestPL, _bestPR);
          const sepLen = _diff.length();
          if (sepLen > 1e-4) _out.copy(_diff).divideScalar(sepLen);
          else _out.copy(torso.left);
          _pushL
            .copy(_out)
            .multiplyScalar(0.65)
            .addScaledVector(torso.left, 0.55)
            .addScaledVector(torso.fwd, 0.15)
            .normalize();
          _pushR
            .copy(_out)
            .multiplyScalar(-0.65)
            .addScaledVector(torso.left, -0.55)
            .addScaledVector(torso.fwd, 0.25)
            .normalize();
        } else {
          _pushR
            .copy(torso.fwd)
            .multiplyScalar(0.75)
            .addScaledVector(torso.left, -0.55)
            .addScaledVector(torso.up, 0.35)
            .normalize();
          _pushL
            .copy(torso.left)
            .multiplyScalar(0.8)
            .addScaledVector(torso.fwd, -0.2)
            .normalize();
        }

        _tR.copy(_bestPR).addScaledVector(_pushR, need * 0.72);
        _tL.copy(_bestPL).addScaledVector(_pushL, need * 0.62);
        rotateJointToward(person, rightRig.arm, _bestPR, _tR, 0.85 * ramp);
        rotateJointToward(person, leftRig.arm, _bestPL, _tL, 0.8 * ramp);
        clampHumerusAxialTwist(rightRig.arm, rightRig.forearm, rightRig.bindQ, 55, 76);
        clampHumerusAxialTwist(leftRig.arm, leftRig.forearm, leftRig.bindQ, 55, 76);
        person.updateMatrixWorld(true);
        relativePos(person, rightRig.mid2, _hPos);
        _hTarget.copy(_hPos).addScaledVector(_pushR, need * 0.4);
        rotateJointToward(person, rightRig.forearm, _hPos, _hTarget, 0.45 * ramp);
        if (isTipPair) {
          relativePos(person, leftRig.mid2, _hPos);
          _hTarget.copy(_hPos).addScaledVector(_pushL, need * 0.35);
          rotateJointToward(person, leftRig.forearm, _hPos, _hTarget, 0.4 * ramp);
        }
        moved = true;
        touchedAny = true;
      }
    }

    if (!moved) break;
  }

  solveFullArmTorsoClearance(person, "Left", {
    shoulderSpan,
    hipSpan,
    sideScale: 1.03,
    iterations: 4,
  });
  solveFullArmTorsoClearance(person, "Right", {
    shoulderSpan,
    hipSpan,
    sideScale: 1.03,
    iterations: 4,
  });
  if (touchedAny) {
    if (leftRig.arm && leftRig.forearm) {
      clampHumerusAxialTwist(leftRig.arm, leftRig.forearm, leftRig.bindQ, 55, 76);
    }
    if (rightRig.arm && rightRig.forearm) {
      clampHumerusAxialTwist(rightRig.arm, rightRig.forearm, rightRig.bindQ, 55, 76);
    }
  }
}

export const SMOOTH_MOVES_DANCE: FortniteDanceDefinition = {
  id: "smooth-moves",
  name: "Smooth Moves",
  clipName: "Fortnite_Smooth_Moves",
  description:
    "K-pop Smooth Moves choreography with crisp knee-up pops, overhead arm waves, wide crouch, high V-pose, 360 spin, and jump hit",
  loop: true,
  bpm: 100,
  credit: SMOOTH_MOVES_CREDIT,
  data: SMOOTH_MOVES_DATA,
  clavicleScale: 0.45,
  handTimelineL: SMOOTH_MOVES_HAND_TIMELINE_L,
  handTimelineR: SMOOTH_MOVES_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    headPitchMinDeg: 18,
    torsoClearance: true,
    fullArmTorsoClearance: true,
    legClearance: true,
    maxStepDeg: 48,
  },
  antiClip: smoothMovesAntiClip,
  face: smoothMovesFace,
};

export default SMOOTH_MOVES_DANCE;
