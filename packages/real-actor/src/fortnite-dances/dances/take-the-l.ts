import * as THREE from "three";

import { constHandTimeline, HAND_POSES, relativePos, relativeQuat } from "../hands";
import { computeTorsoFrame, rotateJointToward } from "../solvers";
import type {
  AntiClipContext,
  ChoreographyPolishContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandPose,
  HandTimeline,
} from "../types";
import { TAKE_THE_L_DATA } from "./take-the-l-data";

export const TAKE_THE_L_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Take the L",
  source: "fortnite_emotes_v2.mdl (@Emote_Dance_Loser)",
  author: "Kodua / Franc1sco (Epic Games Fortnite port)",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended/blob/master/models/player/custom_player/kodua/fortnite_emotes_v2.mdl",
  license: "GPL-3.0",
} as const;

const TAKE_L_WAIST_RELAXED: HandPose = {
  index: 0.2,
  middle: 0.24,
  ring: 0.28,
  pinky: 0.32,
  thumb: 0.16,
  wristRelax: 0.25,
};

const TAKE_L_FOREHEAD: HandPose = {
  ...HAND_POSES.L_SIGN,
  wristRelax: 0.06,
};

export const TAKE_THE_L_HAND_TIMELINE_L: HandTimeline = constHandTimeline(TAKE_L_WAIST_RELAXED);

export const TAKE_THE_L_HAND_TIMELINE_R: HandTimeline = constHandTimeline(TAKE_L_FOREHEAD);

type ThighProbe =
  | { kind: "bone"; bone: THREE.Object3D; distal: boolean }
  | { kind: "foreFrac"; frac: number; distal: boolean };

const _pHead = new THREE.Vector3();
const _pSpine2 = new THREE.Vector3();
const _pEye = new THREE.Vector3();
const _headUp = new THREE.Vector3();
const _skullTop = new THREE.Vector3();
const _skullSeg = new THREE.Line3();
const _pFace = new THREE.Vector3();
const _thighSegL = new THREE.Line3();
const _thighSegR = new THREE.Line3();
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _rawOut = new THREE.Vector3();
const _worstHeadPt = new THREE.Vector3();
const _worstHeadPush = new THREE.Vector3();
const _worstThighPt = new THREE.Vector3();
const _worstThighPush = new THREE.Vector3();
const _target = new THREE.Vector3();
const _livePt = new THREE.Vector3();
const _vIdx = new THREE.Vector3();
const _vThumb = new THREE.Vector3();
const _palmWorld = new THREE.Vector3();
const _abductAxis = new THREE.Vector3();
const _crossVec = new THREE.Vector3();
const _pelvisLow = new THREE.Vector3();
const _torsoAxis = new THREE.Line3();
const _torsoOff = new THREE.Vector3();
const _worstTorsoPt = new THREE.Vector3();
const _worstTorsoPush = new THREE.Vector3();
const _handQ = new THREE.Quaternion();
const _thumbW = new THREE.Quaternion();
const _parentW = new THREE.Quaternion();
const _dq = new THREE.Quaternion();

function sampleThighProbe(
  person: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  probe: ThighProbe,
  out: THREE.Vector3,
): THREE.Vector3 {
  if (probe.kind === "bone") return relativePos(person, probe.bone, out);
  relativePos(person, forearm, _pA);
  relativePos(person, hand, _pB);
  return out.copy(_pA).lerp(_pB, probe.frac);
}

function softPositive(x: number, k = 0.015): number {
  return 0.5 * (x + Math.sqrt(x * x + k * k));
}

export function takeTheLPolish(ctx: ChoreographyPolishContext) {
  const { person, fingerRigR, shoulderSpan } = ctx;

  if (fingerRigR) {
    const th1 = fingerRigR.bones.Thumb[0];
    const th2 = fingerRigR.bones.Thumb[1];
    const th3 = fingerRigR.bones.Thumb[2];
    const idx1 = fingerRigR.bones.Index[0];
    const idx3 = fingerRigR.bones.Index[2];

    if (th2) th2.quaternion.copy(fingerRigR.restQuats.Thumb[1]!);
    if (th3) th3.quaternion.copy(fingerRigR.restQuats.Thumb[2]!);

    if (th1 && th3 && idx1 && idx3) {
      const targetAngle = THREE.MathUtils.degToRad(90);
      for (let iter = 0; iter < 3; iter++) {
        person.updateMatrixWorld(true);
        relativePos(person, idx1, _pA);
        relativePos(person, idx3, _pB);
        _vIdx.subVectors(_pB, _pA);
        relativePos(person, th1, _pA);
        relativePos(person, th3, _pB);
        _vThumb.subVectors(_pB, _pA);
        if (_vIdx.lengthSq() < 1e-6 || _vThumb.lengthSq() < 1e-6) break;
        _vIdx.normalize();
        _vThumb.normalize();

        const curAngle = _vIdx.angleTo(_vThumb);
        const delta = targetAngle - curAngle;
        if (Math.abs(delta) < 0.015) break;

        relativeQuat(person, fingerRigR.hand, _handQ);
        _palmWorld.copy(fingerRigR.palmNormalLocal).applyQuaternion(_handQ).normalize();
        _crossVec.crossVectors(_vIdx, _vThumb);
        const sign = _crossVec.dot(_palmWorld) >= 0 ? 1 : -1;
        _abductAxis.copy(_palmWorld).multiplyScalar(sign);

        const step = THREE.MathUtils.clamp(delta * 0.9, -0.5, 0.95);
        _dq.setFromAxisAngle(_abductAxis, step);
        relativeQuat(person, th1, _thumbW).premultiply(_dq);
        if (th1.parent) {
          th1.parent.updateWorldMatrix(true, false);
          relativeQuat(person, th1.parent, _parentW);
          th1.quaternion.copy(_parentW.invert().multiply(_thumbW));
        } else {
          th1.quaternion.copy(_thumbW);
        }
      }
    }
  }

  const armR = person.getObjectByName("mixamorigRightArm");
  const forearmR = person.getObjectByName("mixamorigRightForeArm");
  const handR = person.getObjectByName("mixamorigRightHand");
  const head = person.getObjectByName("mixamorigHead");
  const spine2 = person.getObjectByName("mixamorigSpine2");
  if (!armR || !forearmR || !handR || !head || !spine2) return;

  const eyeBone =
    person.getObjectByName("mixamorigRightEye") ?? person.getObjectByName("mixamorigLeftEye");
  const minAboveEye = Math.max(0.04, shoulderSpan * 0.108);

  person.updateMatrixWorld(true);
  const torso0 = computeTorsoFrame(person);
  if (!torso0) return;

  relativePos(person, head, _pHead);
  relativePos(person, spine2, _pSpine2);
  _headUp.subVectors(_pHead, _pSpine2);
  if (_headUp.lengthSq() < 1e-6) _headUp.copy(torso0.up);
  else _headUp.normalize();

  if (eyeBone) {
    relativePos(person, eyeBone, _pEye);
  } else {
    _pEye.copy(_pHead).addScaledVector(_headUp, Math.max(0.078, shoulderSpan * 0.245));
  }

  relativePos(person, handR, _pt);
  const rawAboveEye = _pt.y - _pEye.y;
  const targetAboveEye = minAboveEye + 0.16 * softPositive(rawAboveEye + 0.04, 0.02);
  const targetY = _pEye.y + targetAboveEye;

  for (let iter = 0; iter < 10; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    relativePos(person, handR, _pt);
    const errY = targetY - _pt.y;
    if (errY <= 0.0015) break;

    _target.set(_pt.x, targetY, _pt.z).addScaledVector(torso.fwd, errY * 0.18);
    rotateJointToward(person, armR, _pt, _target, 0.85);
    person.updateMatrixWorld(true);
    relativePos(person, handR, _livePt);
    rotateJointToward(person, forearmR, _livePt, _target, 0.35);
  }
}

export function takeTheLAntiClip(ctx: AntiClipContext) {
  const { person, shoulderSpan, hipSpan } = ctx;
  const minSkullDist = Math.max(0.135, shoulderSpan * 0.32);
  const minFaceDist = Math.max(0.115, shoulderSpan * 0.27);
  const minThighDist = Math.max(0.142, hipSpan * 0.74);

  const head = person.getObjectByName("mixamorigHead");
  const spine2 = person.getObjectByName("mixamorigSpine2");
  if (!head || !spine2) return;

  const upLegL = person.getObjectByName("mixamorigLeftUpLeg");
  const legL = person.getObjectByName("mixamorigLeftLeg");
  const upLegR = person.getObjectByName("mixamorigRightUpLeg");
  const legR = person.getObjectByName("mixamorigRightLeg");
  const thighSegs: THREE.Line3[] = [];

  const sideRigs = (["Left", "Right"] as const)
    .map((side) => {
      const arm = person.getObjectByName(`mixamorig${side}Arm`);
      const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
      const hand = person.getObjectByName(`mixamorig${side}Hand`);
      if (!arm || !forearm || !hand) return null;
      const headProbes = [
        hand,
        person.getObjectByName(`mixamorig${side}HandIndex1`),
        person.getObjectByName(`mixamorig${side}HandIndex2`),
        person.getObjectByName(`mixamorig${side}HandIndex3`),
        person.getObjectByName(`mixamorig${side}HandMiddle1`),
        person.getObjectByName(`mixamorig${side}HandMiddle2`),
        person.getObjectByName(`mixamorig${side}HandThumb1`),
        person.getObjectByName(`mixamorig${side}HandThumb2`),
        person.getObjectByName(`mixamorig${side}HandThumb3`),
        person.getObjectByName(`mixamorig${side}HandPinky2`),
      ].filter((b): b is THREE.Object3D => Boolean(b));
      const tipTorsoProbes = [
        person.getObjectByName(`mixamorig${side}HandIndex3`),
        person.getObjectByName(`mixamorig${side}HandMiddle3`),
        person.getObjectByName(`mixamorig${side}HandRing3`),
        person.getObjectByName(`mixamorig${side}HandPinky3`),
        person.getObjectByName(`mixamorig${side}HandThumb1`),
        person.getObjectByName(`mixamorig${side}HandThumb2`),
        person.getObjectByName(`mixamorig${side}HandThumb3`),
      ].filter((b): b is THREE.Object3D => Boolean(b));
      const mid2 = person.getObjectByName(`mixamorig${side}HandMiddle2`);
      const idx2 = person.getObjectByName(`mixamorig${side}HandIndex2`);
      const thighProbes: ThighProbe[] = [
        { kind: "bone", bone: forearm, distal: false },
        { kind: "foreFrac", frac: 0.35, distal: true },
        { kind: "foreFrac", frac: 0.65, distal: true },
        { kind: "bone", bone: hand, distal: true },
        ...(mid2 ? [{ kind: "bone" as const, bone: mid2, distal: true }] : []),
        ...(idx2 ? [{ kind: "bone" as const, bone: idx2, distal: true }] : []),
      ];
      return {
        ownSign: side === "Left" ? 1 : -1,
        arm,
        forearm,
        hand,
        headProbes,
        tipTorsoProbes,
        thighProbes,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  for (let iter = 0; iter < 10; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    relativePos(person, head, _pHead);
    relativePos(person, spine2, _pSpine2);
    _headUp.subVectors(_pHead, _pSpine2);
    if (_headUp.lengthSq() < 1e-6) _headUp.copy(torso.up);
    else _headUp.normalize();
    _skullTop.copy(_pHead).addScaledVector(_headUp, 0.16);
    _skullSeg.set(_pHead, _skullTop);
    _pFace.copy(_pHead).addScaledVector(torso.fwd, 0.095).addScaledVector(_headUp, 0.055);

    _pelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.1);
    _torsoAxis.set(_pelvisLow, torso.spine2);
    const torsoH = torso.spine2.distanceTo(torso.hips);

    thighSegs.length = 0;
    if (upLegL && legL) {
      relativePos(person, upLegL, _pA);
      relativePos(person, legL, _pB);
      _thighSegL.set(_pA, _pB);
      thighSegs.push(_thighSegL);
    }
    if (upLegR && legR) {
      relativePos(person, upLegR, _pA);
      relativePos(person, legR, _pB);
      _thighSegR.set(_pA, _pB);
      thighSegs.push(_thighSegR);
    }

    let moved = false;

    for (const rig of sideRigs) {
      const { ownSign, arm, forearm, hand, headProbes, tipTorsoProbes, thighProbes } = rig;

      let worstHeadPen = 0;
      let worstHeadBone: THREE.Object3D | null = null;

      for (const bone of headProbes) {
        relativePos(person, bone, _pt);
        _skullSeg.closestPointToPoint(_pt, true, _closest);

        _diff.subVectors(_pt, _closest);
        const dSkull = _diff.length();
        if (dSkull < minSkullDist) {
          const pen = minSkullDist - dSkull;
          if (pen > worstHeadPen) {
            worstHeadPen = pen;
            worstHeadBone = bone;
            _worstHeadPt.copy(_pt);
            if (_diff.lengthSq() > 1e-6) _rawOut.copy(_diff).normalize();
            else _rawOut.copy(torso.fwd);
            _worstHeadPush
              .copy(_rawOut)
              .multiplyScalar(0.3)
              .addScaledVector(torso.fwd, 0.85)
              .addScaledVector(torso.up, 0.22)
              .normalize();
          }
        }

        _diff.subVectors(_pt, _pFace);
        const dFace = _diff.length();
        if (dFace < minFaceDist) {
          const pen = minFaceDist - dFace;
          if (pen > worstHeadPen) {
            worstHeadPen = pen;
            worstHeadBone = bone;
            _worstHeadPt.copy(_pt);
            if (_diff.lengthSq() > 1e-6) _rawOut.copy(_diff).normalize();
            else _rawOut.copy(torso.fwd);
            _worstHeadPush
              .copy(_rawOut)
              .multiplyScalar(0.3)
              .addScaledVector(torso.fwd, 0.85)
              .addScaledVector(torso.up, 0.22)
              .normalize();
          }
        }
      }

      if (worstHeadPen > 0.001 && worstHeadBone) {
        _target.copy(_worstHeadPt).addScaledVector(_worstHeadPush, worstHeadPen + 0.007);
        rotateJointToward(person, forearm, _worstHeadPt, _target, 0.65);
        person.updateMatrixWorld(true);
        relativePos(person, worstHeadBone, _livePt);
        rotateJointToward(person, arm, _livePt, _target, 0.55);
        moved = true;
      }

      let worstTorsoPen = 0;
      let worstTorsoBone: THREE.Object3D | null = null;
      const tipPad = 0.056;
      for (const bone of tipTorsoProbes) {
        relativePos(person, bone, _pt);
        const yRel = _torsoOff.subVectors(_pt, torso.hips).dot(torso.up);
        if (yRel < -0.14 || yRel > torsoH + 0.12) continue;
        _torsoAxis.closestPointToPoint(_pt, true, _closest);
        _torsoOff.subVectors(_pt, _closest);
        const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
        const fwdCenter = THREE.MathUtils.lerp(0.014, 0.036, hFrac);
        const dFwd = _torsoOff.dot(torso.fwd) - fwdCenter;
        const dSide = _torsoOff.dot(torso.left);
        const rFwd =
          dFwd >= 0
            ? Math.max(0.14, shoulderSpan * THREE.MathUtils.lerp(0.34, 0.385, hFrac) + tipPad)
            : Math.max(
                0.17,
                Math.max(hipSpan * 0.72, shoulderSpan * 0.36) + fwdCenter + tipPad + 0.012,
              );
        const sideBase =
          dFwd < 0
            ? THREE.MathUtils.lerp(0.41, 0.45, hFrac)
            : THREE.MathUtils.lerp(0.39, 0.43, hFrac);
        const rSide = Math.max(0.132, shoulderSpan * sideBase + tipPad);
        const ellip = Math.hypot(dFwd / rFwd, dSide / rSide);
        if (ellip < 1.0) {
          const pen = (1.0 - ellip) * Math.max(rFwd, rSide);
          if (pen > worstTorsoPen) {
            worstTorsoPen = pen;
            worstTorsoBone = bone;
            _worstTorsoPt.copy(_pt);
            _worstTorsoPush
              .copy(torso.fwd)
              .multiplyScalar(0.88)
              .addScaledVector(torso.left, ownSign * 0.38)
              .addScaledVector(torso.up, 0.12)
              .normalize();
          }
        }
      }

      if (worstTorsoPen > 0.001 && worstTorsoBone) {
        _target.copy(_worstTorsoPt).addScaledVector(_worstTorsoPush, worstTorsoPen + 0.008);
        rotateJointToward(person, forearm, _worstTorsoPt, _target, 0.58);
        person.updateMatrixWorld(true);
        relativePos(person, worstTorsoBone, _livePt);
        rotateJointToward(person, arm, _livePt, _target, 0.52);
        moved = true;
      }

      let worstThighPen = 0;
      let worstThighProbe: ThighProbe | null = null;

      for (const probe of thighProbes) {
        sampleThighProbe(person, forearm, hand, probe, _pt);
        for (const seg of thighSegs) {
          seg.closestPointToPoint(_pt, true, _closest);
          _diff.subVectors(_pt, _closest);
          const d = _diff.length();
          if (d < minThighDist) {
            const pen = minThighDist - d;
            if (pen > worstThighPen) {
              worstThighPen = pen;
              worstThighProbe = probe;
              _worstThighPt.copy(_pt);
              if (_diff.lengthSq() > 1e-6) _rawOut.copy(_diff).normalize();
              else _rawOut.copy(torso.left).multiplyScalar(ownSign);
              _worstThighPush
                .copy(_rawOut)
                .multiplyScalar(0.45)
                .addScaledVector(torso.up, 0.58)
                .addScaledVector(torso.left, ownSign * 0.62)
                .addScaledVector(torso.fwd, 0.25)
                .normalize();
            }
          }
        }
      }

      if (worstThighPen > 0.001 && worstThighProbe) {
        _target.copy(_worstThighPt).addScaledVector(_worstThighPush, worstThighPen + 0.007);
        rotateJointToward(person, arm, _worstThighPt, _target, worstThighProbe.distal ? 0.8 : 0.88);
        if (worstThighProbe.distal) {
          person.updateMatrixWorld(true);
          sampleThighProbe(person, forearm, hand, worstThighProbe, _livePt);
          rotateJointToward(person, forearm, _livePt, _target, 0.42);
        }
        moved = true;
      }
    }

    if (!moved) break;
  }
}

export function takeTheLFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = TAKE_THE_L_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const kickPulse = Math.sin(u * Math.PI * 2) ** 2;
  const smirk = 0.32 + 0.16 * kickPulse;
  const smileBase = 0.48 + 0.16 * kickPulse;
  const browCock = 0.38 + 0.3 * kickPulse;

  return {
    mouthSmileLeft: THREE.MathUtils.clamp(smileBase - smirk * 0.45, 0, 1),
    mouthSmileRight: THREE.MathUtils.clamp(smileBase + smirk * 0.8, 0, 1),
    cheekSquintLeft: smileBase * 0.44,
    cheekSquintRight: Math.min(0.9, smileBase * 0.6 + 0.16),
    eyeSquintLeft: THREE.MathUtils.clamp(0.28 + 0.16 * kickPulse, 0, 0.68),
    eyeSquintRight: THREE.MathUtils.clamp(0.14 + 0.08 * kickPulse, 0, 0.5),
    jawOpen: THREE.MathUtils.clamp(0.06 + 0.12 * kickPulse, 0, 0.35),
    browInnerUp: browCock * 0.45,
    browOuterUpLeft: browCock * 0.35,
    browOuterUpRight: Math.min(0.94, browCock + 0.28),
  };
}

export const TAKE_THE_L_DANCE: FortniteDanceDefinition = {
  id: "take-the-l",
  name: "Take the L",
  clipName: "Fortnite_Take_The_L",
  description:
    "Iconic mocking Take the L dance with crisp forehead L-sign, relaxed waist hand, and alternating bouncy side leg kicks",
  loop: true,
  bpm: 150,
  credit: TAKE_THE_L_CREDIT,
  data: TAKE_THE_L_DATA,
  clavicleScale: 0.45,
  handTimelineL: TAKE_THE_L_HAND_TIMELINE_L,
  handTimelineR: TAKE_THE_L_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 10,
    fullArmTorsoClearance: true,
    leftFrontOffset: () => 0.032,
    legClearance: true,
    limbAlignBones: [
      "mixamorigLeftUpLeg",
      "mixamorigLeftLeg",
      "mixamorigRightUpLeg",
      "mixamorigRightLeg",
      "mixamorigLeftArm",
      "mixamorigLeftForeArm",
      "mixamorigRightArm",
      "mixamorigRightForeArm",
      "mixamorigRightHand",
    ],
  },
  polish: takeTheLPolish,
  antiClip: takeTheLAntiClip,
  face: takeTheLFace,
};

export default TAKE_THE_L_DANCE;
