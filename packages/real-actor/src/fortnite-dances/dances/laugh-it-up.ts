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
import { LAUGH_IT_UP_DATA } from "./laugh-it-up-data";

export const LAUGH_IT_UP_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Laugh It Up",
  source: "Fortnite Emotes Extended (fortnite_emotes_v2.mdl @Emote_Laugh)",
  author: "Kodua / Franc1sco",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended/blob/master/models/player/custom_player/kodua/fortnite_emotes_v2.mdl",
  license: "GPL-3.0",
} as const;

const BELLY_OPEN: HandPose = {
  ...HAND_POSES.OPEN,
  wristRelax: 0.68,
};

const SLAP_OPEN: HandPose = {
  index: 0.04,
  middle: 0.04,
  ring: 0.06,
  pinky: 0.08,
  thumb: 0.05,
  wristRelax: 0.64,
};

const DUR = LAUGH_IT_UP_DATA.duration;

export const LAUGH_IT_UP_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [1.05, HAND_POSES.LOOSE],
  [1.22, BELLY_OPEN],
  [1.92, BELLY_OPEN],
  [2.08, HAND_POSES.LOOSE],
  [4.82, HAND_POSES.LOOSE],
  [5.0, BELLY_OPEN],
  [5.92, BELLY_OPEN],
  [6.08, SLAP_OPEN],
  [6.78, SLAP_OPEN],
  [6.98, HAND_POSES.LOOSE],
  [DUR, HAND_POSES.LOOSE],
];

export const LAUGH_IT_UP_HAND_TIMELINE_R: HandTimeline = [
  [0.0, BELLY_OPEN],
  [1.12, BELLY_OPEN],
  [1.32, HAND_POSES.OPEN],
  [1.92, HAND_POSES.OPEN],
  [2.08, SLAP_OPEN],
  [2.78, SLAP_OPEN],
  [2.98, HAND_POSES.JAZZ],
  [3.48, HAND_POSES.JAZZ],
  [3.65, SLAP_OPEN],
  [4.78, SLAP_OPEN],
  [5.0, HAND_POSES.OPEN],
  [5.92, HAND_POSES.OPEN],
  [6.08, HAND_POSES.LOOSE],
  [6.85, HAND_POSES.LOOSE],
  [7.02, HAND_POSES.OPEN],
  [7.22, HAND_POSES.OPEN],
  [DUR, BELLY_OPEN],
];

const DISTAL_HAND_SUFFIXES = [
  "Index2",
  "Index3",
  "Middle2",
  "Middle3",
  "Ring2",
  "Ring3",
  "Pinky2",
  "Pinky3",
  "Thumb2",
  "Thumb3",
] as const;

type TorsoProbe =
  | { kind: "bone"; bone: THREE.Object3D; pad: number; preferForearm: boolean; isProximal: boolean }
  | { kind: "upperFrac"; frac: number; pad: number; preferForearm: boolean; isProximal: boolean }
  | { kind: "foreFrac"; frac: number; pad: number; preferForearm: boolean; isProximal: boolean };

const _identQ = new THREE.Quaternion();
const _upY = new THREE.Vector3(0, 1, 0);
const _hq = new THREE.Quaternion();
const _restInvQ = new THREE.Quaternion();
const _curFwd = new THREE.Vector3();
const _horizFwd = new THREE.Vector3();
const _horizTorso = new THREE.Vector3();
const _pitchAxis = new THREE.Vector3();
const _fixQ = new THREE.Quaternion();
const _stepQ = new THREE.Quaternion();
const _worldQ = new THREE.Quaternion();
const _parentQ = new THREE.Quaternion();

const _spineUp = new THREE.Vector3();
const _spineFwd = new THREE.Vector3();
const _spineLeft = new THREE.Vector3();
const _pelvisLow = new THREE.Vector3();
const _spineAxis = new THREE.Line3();
const _thighSegL = new THREE.Line3();
const _thighSegR = new THREE.Line3();
const _thighSegs = [_thighSegL, _thighSegR] as const;
const _pt = new THREE.Vector3();
const _segA = new THREE.Vector3();
const _segB = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _off = new THREE.Vector3();
const _push = new THREE.Vector3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();
const _target = new THREE.Vector3();
const _livePt = new THREE.Vector3();

function measureHeadPitchDeg(
  person: THREE.Object3D,
  head: THREE.Object3D,
  restHeadFwd: THREE.Vector3,
  restHeadQuat: THREE.Quaternion,
): number {
  relativeQuat(person, head, _hq);
  _restInvQ.copy(restHeadQuat).invert();
  _hq.multiply(_restInvQ);
  _curFwd.copy(restHeadFwd).applyQuaternion(_hq);
  return THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(_curFwd.y, -1, 1)));
}

export function laughItUpPolish(ctx: ChoreographyPolishContext) {
  const { person, restHeadFwd, restHeadQuat } = ctx;
  const maxKneeStartDeg = 9;
  const maxHeadCapDeg = 18;

  person.updateMatrixWorld(true);
  const head = person.getObjectByName("mixamorigHead");
  const neck = person.getObjectByName("mixamorigNeck");
  if (!head) return;

  const initialPitchDeg = measureHeadPitchDeg(person, head, restHeadFwd, restHeadQuat);
  if (initialPitchDeg <= maxKneeStartDeg) return;

  const span = maxHeadCapDeg - maxKneeStartDeg;
  const targetDeg =
    maxKneeStartDeg + span * Math.tanh((initialPitchDeg - maxKneeStartDeg) / (span * 1.6));

  for (let pass = 0; pass < 3; pass++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    const pitchDeg = measureHeadPitchDeg(person, head, restHeadFwd, restHeadQuat);
    const fixRad = THREE.MathUtils.degToRad(pitchDeg - targetDeg);
    if (fixRad <= 1e-4) break;

    _horizFwd.set(_curFwd.x, 0, _curFwd.z);
    _horizTorso.set(torso.fwd.x, 0, torso.fwd.z);
    if (_horizFwd.lengthSq() > 0.02 && _horizFwd.dot(torso.fwd) > 0) {
      _pitchAxis.crossVectors(_upY, _horizFwd).normalize();
    } else if (_horizTorso.lengthSq() > 0.02) {
      _pitchAxis.crossVectors(_upY, _horizTorso).normalize();
    } else {
      _pitchAxis.copy(torso.left);
    }

    _fixQ.setFromAxisAngle(_pitchAxis, fixRad);
    if (neck) {
      _stepQ.copy(_fixQ).slerp(_identQ, 0.55);
      relativeQuat(person, neck, _worldQ).premultiply(_stepQ);
      if (neck.parent) {
        neck.parent.updateWorldMatrix(true, false);
        relativeQuat(person, neck.parent, _parentQ);
        neck.quaternion.copy(_parentQ.invert().multiply(_worldQ));
      }
    }
    person.updateMatrixWorld(true);
    _stepQ.copy(_fixQ).slerp(_identQ, 0.45);
    relativeQuat(person, head, _worldQ).premultiply(_stepQ);
    if (head.parent) {
      head.parent.updateWorldMatrix(true, false);
      relativeQuat(person, head.parent, _parentQ);
      head.quaternion.copy(_parentQ.invert().multiply(_worldQ));
    }
  }
}

function sampleTorsoProbe(
  person: THREE.Object3D,
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  pr: TorsoProbe,
  out: THREE.Vector3,
): THREE.Vector3 {
  if (pr.kind === "bone") return relativePos(person, pr.bone, out);
  if (pr.kind === "upperFrac") {
    relativePos(person, arm, _segA);
    relativePos(person, forearm, _segB);
    return out.copy(_segA).lerp(_segB, pr.frac);
  }
  relativePos(person, forearm, _segA);
  relativePos(person, hand, _segB);
  return out.copy(_segA).lerp(_segB, pr.frac);
}

function solveAnteriorTorsoPass(
  person: THREE.Object3D,
  side: "Left" | "Right",
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  probes: readonly TorsoProbe[],
  shoulderSpan: number,
  hipSpan: number,
  iterations: number,
) {
  const ownSign = side === "Left" ? 1 : -1;

  for (let iter = 0; iter < iterations; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    _spineUp.subVectors(torso.spine2, torso.hips).normalize();
    _spineFwd.crossVectors(torso.left, _spineUp).normalize();
    _spineLeft.crossVectors(_spineUp, _spineFwd).normalize();

    const torsoH = torso.spine2.distanceTo(torso.hips);
    _pelvisLow.copy(torso.hips).addScaledVector(_spineUp, -0.1);
    _spineAxis.set(_pelvisLow, torso.spine2);

    let worstPen = 0;
    let worstProbe: TorsoProbe | null = null;

    for (const pr of probes) {
      sampleTorsoProbe(person, arm, forearm, hand, pr, _pt);
      const yRel = _off.subVectors(_pt, torso.hips).dot(_spineUp);
      if (yRel < -0.14 || yRel > torsoH + 0.14) continue;

      _spineAxis.closestPointToPoint(_pt, true, _closest);
      _off.subVectors(_pt, _closest);
      const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
      const fwdCenter = THREE.MathUtils.lerp(0.014, 0.032, hFrac);
      const dFwd = _off.dot(_spineFwd) - fwdCenter;
      const dSide = _off.dot(_spineLeft);

      const rFwdFront =
        Math.max(0.134, shoulderSpan * THREE.MathUtils.lerp(0.33, 0.37, hFrac), hipSpan * 0.78) +
        pr.pad;
      const rFwdBack = Math.max(0.16, hipSpan * 0.72, shoulderSpan * 0.35) + fwdCenter + pr.pad;
      const sidePad = pr.kind === "upperFrac" ? pr.pad * 0.65 : pr.pad;
      const rSide =
        Math.max(0.134, shoulderSpan * THREE.MathUtils.lerp(0.39, 0.43, hFrac), hipSpan * 0.76) +
        sidePad;

      const rFwd = dFwd >= 0 ? rFwdFront : rFwdBack;
      const uFwd = dFwd / rFwd;
      const uSide = dSide / rSide;
      const ellip = Math.hypot(uFwd, uSide);

      if (ellip < 1.0) {
        let pen = (1.0 - ellip) * Math.max(rFwd, rSide);
        if (!pr.isProximal && dFwd < 0 && Math.abs(uSide) < 0.96) {
          const anteriorSurface = rFwdFront * Math.sqrt(Math.max(0, 1 - uSide * uSide));
          pen = Math.max(pen, anteriorSurface - dFwd);
        }
        if (pen > worstPen) {
          worstPen = pen;
          worstProbe = pr;
          _worstPt.copy(_pt);
          const ownSideNorm = THREE.MathUtils.clamp((dSide * ownSign) / rSide, 0, 1);
          const fwdW = pr.isProximal ? 0.34 : THREE.MathUtils.lerp(0.98, 0.76, ownSideNorm);
          const sideW = pr.isProximal ? 0.93 : THREE.MathUtils.lerp(0.18, 0.62, ownSideNorm);
          _worstPush
            .copy(_spineFwd)
            .multiplyScalar(fwdW)
            .addScaledVector(_spineLeft, ownSign * sideW)
            .normalize();
        }
      }
    }

    if (worstPen <= 0.002 || !worstProbe) break;

    const pushAmt = Math.min(worstPen + 0.006, 0.12);
    _target.copy(_worstPt).addScaledVector(_worstPush, pushAmt);
    if (worstProbe.preferForearm) {
      rotateJointToward(person, forearm, _worstPt, _target, 0.42);
      person.updateMatrixWorld(true);
      sampleTorsoProbe(person, arm, forearm, hand, worstProbe, _livePt);
      rotateJointToward(person, arm, _livePt, _target, 0.68);
    } else {
      rotateJointToward(person, arm, _worstPt, _target, 0.72);
    }
  }
}

function solveThighPass(
  person: THREE.Object3D,
  side: "Left" | "Right",
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  probeBones: readonly THREE.Object3D[],
  upLegL: THREE.Object3D,
  legL: THREE.Object3D,
  upLegR: THREE.Object3D,
  legR: THREE.Object3D,
  hipSpan: number,
  iterations: number,
) {
  const thighR0 = Math.max(0.142, hipSpan * 0.76);
  const kneeR1 = Math.max(0.132, hipSpan * 0.7);
  const ownSign = side === "Left" ? 1 : -1;

  for (let iter = 0; iter < iterations; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    _spineUp.subVectors(torso.spine2, torso.hips).normalize();
    _spineFwd.crossVectors(torso.left, _spineUp).normalize();
    _spineLeft.crossVectors(_spineUp, _spineFwd).normalize();

    relativePos(person, upLegL, _thighSegL.start);
    relativePos(person, legL, _thighSegL.end);
    relativePos(person, upLegR, _thighSegR.start);
    relativePos(person, legR, _thighSegR.end);

    let worstPen = 0;
    let worstBone: THREE.Object3D | null = null;
    let isForearmProbe = false;

    for (const bone of probeBones) {
      relativePos(person, bone, _pt);
      for (const seg of _thighSegs) {
        const u = seg.closestPointToPointParameter(_pt, true);
        seg.at(u, _closest);
        const minR = THREE.MathUtils.lerp(thighR0, kneeR1, u);
        const d = _pt.distanceTo(_closest);
        if (d < minR) {
          const pen = minR - d;
          if (pen > worstPen) {
            worstPen = pen;
            worstBone = bone;
            isForearmProbe = false;
            _worstPt.copy(_pt);
            _push.subVectors(_pt, _closest);
            if (_push.lengthSq() < 1e-6) {
              _push.copy(_upY);
            } else {
              _push.normalize();
            }
            const pushInward = _push.dot(_spineLeft) * ownSign;
            if (pushInward < 0) _push.addScaledVector(_spineLeft, -pushInward * ownSign);
            _push
              .multiplyScalar(0.35)
              .addScaledVector(_upY, 0.78)
              .addScaledVector(_spineLeft, ownSign * 0.32)
              .normalize();
            _worstPush.copy(_push);
          }
        }
      }
    }

    relativePos(person, forearm, _segA);
    relativePos(person, hand, _segB);
    _pt.copy(_segA).lerp(_segB, 0.55);
    for (const seg of _thighSegs) {
      const u = seg.closestPointToPointParameter(_pt, true);
      seg.at(u, _closest);
      const minR = THREE.MathUtils.lerp(thighR0, kneeR1, u) + 0.012;
      const d = _pt.distanceTo(_closest);
      if (d < minR) {
        const pen = minR - d;
        if (pen > worstPen) {
          worstPen = pen;
          worstBone = null;
          isForearmProbe = true;
          _worstPt.copy(_pt);
          _push.subVectors(_pt, _closest);
          if (_push.lengthSq() < 1e-6) {
            _push.copy(_upY);
          } else {
            _push.normalize();
          }
          const pushInward = _push.dot(_spineLeft) * ownSign;
          if (pushInward < 0) _push.addScaledVector(_spineLeft, -pushInward * ownSign);
          _push
            .multiplyScalar(0.35)
            .addScaledVector(_upY, 0.78)
            .addScaledVector(_spineLeft, ownSign * 0.35)
            .normalize();
          _worstPush.copy(_push);
        }
      }
    }

    if (worstPen <= 0.001) break;
    const ramp = Math.min(1, worstPen / 0.015);
    _target.copy(_worstPt).addScaledVector(_worstPush, worstPen + 0.006);
    if (isForearmProbe) {
      rotateJointToward(person, arm, _worstPt, _target, 0.75 * ramp);
    } else if (worstBone) {
      rotateJointToward(person, arm, _worstPt, _target, 0.7 * ramp);
      person.updateMatrixWorld(true);
      relativePos(person, worstBone, _livePt);
      rotateJointToward(person, forearm, _livePt, _target, 0.28 * ramp);
    }
  }
}

export function laughItUpAntiClip(ctx: AntiClipContext) {
  const { person, hipSpan, shoulderSpan } = ctx;
  const upLegL = person.getObjectByName("mixamorigLeftUpLeg");
  const legL = person.getObjectByName("mixamorigLeftLeg");
  const upLegR = person.getObjectByName("mixamorigRightUpLeg");
  const legR = person.getObjectByName("mixamorigRightLeg");
  if (!upLegL || !legL || !upLegR || !legR) return;

  for (const side of ["Left", "Right"] as const) {
    const arm = person.getObjectByName(`mixamorig${side}Arm`);
    const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
    const hand = person.getObjectByName(`mixamorig${side}Hand`);
    if (!arm || !forearm || !hand) continue;

    const handBones: THREE.Object3D[] = [hand];
    for (const suffix of DISTAL_HAND_SUFFIXES) {
      const b = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
      if (b) handBones.push(b);
    }

    const torsoProbes: TorsoProbe[] = [
      { kind: "upperFrac", frac: 0.5, pad: 0.038, preferForearm: false, isProximal: true },
      { kind: "upperFrac", frac: 0.75, pad: 0.042, preferForearm: false, isProximal: true },
      { kind: "bone", bone: forearm, pad: 0.046, preferForearm: false, isProximal: true },
      { kind: "foreFrac", frac: 0.25, pad: 0.044, preferForearm: false, isProximal: false },
      { kind: "foreFrac", frac: 0.55, pad: 0.044, preferForearm: false, isProximal: false },
      { kind: "foreFrac", frac: 0.78, pad: 0.044, preferForearm: true, isProximal: false },
      { kind: "bone", bone: hand, pad: 0.042, preferForearm: true, isProximal: false },
    ];
    for (let i = 1; i < handBones.length; i++) {
      torsoProbes.push({
        kind: "bone",
        bone: handBones[i]!,
        pad: 0.036,
        preferForearm: true,
        isProximal: false,
      });
    }

    solveAnteriorTorsoPass(person, side, arm, forearm, hand, torsoProbes, shoulderSpan, hipSpan, 10);
    solveThighPass(person, side, arm, forearm, hand, handBones, upLegL, legL, upLegR, legR, hipSpan, 6);
    solveAnteriorTorsoPass(person, side, arm, forearm, hand, torsoProbes, shoulderSpan, hipSpan, 4);
    solveThighPass(person, side, arm, forearm, hand, handBones, upLegL, legL, upLegR, legR, hipSpan, 5);
  }
}

export function laughItUpFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = LAUGH_IT_UP_DATA.duration;
  const wrapped = ((safeT % dur) + dur) % dur;

  const seamBurst = Math.max(
    windowWeight(wrapped, -0.55, 1.15, 0.1, 0.14),
    windowWeight(wrapped, 6.88, dur + 1.15, 0.1, 0.14),
  );
  const burst = Math.max(
    seamBurst,
    windowWeight(wrapped, 1.22, 1.98, 0.12, 0.12),
    windowWeight(wrapped, 2.02, 2.82, 0.12, 0.14),
    windowWeight(wrapped, 2.9, 3.55, 0.1, 0.1),
    windowWeight(wrapped, 3.6, 4.82, 0.12, 0.16),
    windowWeight(wrapped, 4.92, 5.98, 0.14, 0.14),
    windowWeight(wrapped, 6.02, 6.82, 0.12, 0.14),
  );

  const cackle = 0.5 + 0.5 * Math.sin((wrapped / dur) * Math.PI * 2 * 14);
  const heeHaw = 0.5 + 0.5 * Math.sin((wrapped / dur) * Math.PI * 2 * 5);
  const peakBoost = Math.max(
    windowWeight(wrapped, 2.95, 3.5, 0.1, 0.12),
    windowWeight(wrapped, 5.02, 5.88, 0.14, 0.16),
    windowWeight(wrapped, 6.92, 7.36, 0.1, 0.1),
  );

  const smile = THREE.MathUtils.clamp(0.45 + 0.4 * burst + 0.1 * peakBoost, 0, 0.96);
  const jawOpen = THREE.MathUtils.clamp(
    0.18 + 0.34 * burst + 0.28 * burst * cackle + 0.16 * peakBoost,
    0,
    0.92,
  );
  const cheek = THREE.MathUtils.clamp(0.32 + 0.45 * burst + 0.12 * heeHaw * burst, 0, 0.88);
  const eyeSquint = THREE.MathUtils.clamp(0.24 + 0.4 * burst + 0.12 * peakBoost, 0, 0.76);
  const browUp = THREE.MathUtils.clamp(0.18 + 0.32 * peakBoost + 0.18 * burst * cackle, 0, 0.72);
  const upperLip = THREE.MathUtils.clamp(0.14 + 0.24 * burst + 0.14 * peakBoost, 0, 0.5);
  const sneer = THREE.MathUtils.clamp(0.1 + 0.18 * burst + 0.1 * peakBoost, 0, 0.36);

  return {
    mouthSmileLeft: smile,
    mouthSmileRight: Math.min(0.98, smile + 0.03 * peakBoost),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: eyeSquint,
    eyeSquintRight: eyeSquint,
    jawOpen,
    mouthUpperUpLeft: upperLip,
    mouthUpperUpRight: upperLip,
    noseSneerLeft: sneer,
    noseSneerRight: sneer,
    browInnerUp: browUp * 0.6,
    browOuterUpLeft: browUp,
    browOuterUpRight: browUp,
  };
}

export const LAUGH_IT_UP_DANCE: FortniteDanceDefinition = {
  id: "laugh-it-up",
  name: "Laugh It Up",
  clipName: "Fortnite_Laugh_It_Up",
  description:
    "Iconic donkey hee-haw belly laugh: doubling over clutching the stomach, slapping the knees, and throwing the head back cackling",
  loop: true,
  credit: LAUGH_IT_UP_CREDIT,
  data: LAUGH_IT_UP_DATA,
  clavicleScale: 0.45,
  handTimelineL: LAUGH_IT_UP_HAND_TIMELINE_L,
  handTimelineR: LAUGH_IT_UP_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: null,
    torsoClearance: false,
    fullArmTorsoClearance: false,
    legClearance: true,
    maxStepDeg: 48,
  },
  polish: laughItUpPolish,
  antiClip: laughItUpAntiClip,
  face: laughItUpFace,
};

export default LAUGH_IT_UP_DANCE;
