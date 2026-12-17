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
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";
import { SCENARIO_DATA } from "./scenario-data";

export const SCENARIO_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Scenario",
  source: "Fortnite-Emotes-Extended (fortnite_emotes_v2.mdl @Emote_Scenario)",
  author: "Franc1sco / Kodua",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended/blob/master/models/player/custom_player/kodua/fortnite_emotes_v2.mdl",
  license: "GPL-3.0",
} as const;

export const SCENARIO_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.TUCK],
  [1.45, HAND_POSES.LOOSE],
  [1.86, HAND_POSES.TUCK],
  [2.32, HAND_POSES.TUCK],
  [2.52, HAND_POSES.OPEN],
  [2.84, HAND_POSES.JAZZ],
  [3.04, HAND_POSES.TUCK],
  [3.42, HAND_POSES.FIST],
  [5.48, HAND_POSES.FIST],
  [5.72, HAND_POSES.OPEN],
  [6.02, HAND_POSES.JAZZ],
  [6.22, HAND_POSES.LOOSE],
  [6.96, HAND_POSES.LOOSE],
  [7.16, HAND_POSES.FIST],
  [7.78, HAND_POSES.FIST],
  [7.96, HAND_POSES.TUCK],
  [8.133333, HAND_POSES.TUCK],
];

export const SCENARIO_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.TUCK],
  [1.45, HAND_POSES.LOOSE],
  [1.86, HAND_POSES.TUCK],
  [2.32, HAND_POSES.TUCK],
  [2.52, HAND_POSES.OPEN],
  [2.84, HAND_POSES.JAZZ],
  [3.04, HAND_POSES.TUCK],
  [3.48, HAND_POSES.OPEN],
  [4.12, HAND_POSES.WAVE],
  [4.38, HAND_POSES.FIST],
  [5.54, HAND_POSES.FIST],
  [5.78, HAND_POSES.LOOSE],
  [6.96, HAND_POSES.LOOSE],
  [7.16, HAND_POSES.FIST],
  [7.78, HAND_POSES.FIST],
  [7.96, HAND_POSES.TUCK],
  [8.133333, HAND_POSES.TUCK],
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
  "Thumb2",
  "Thumb3",
] as const;

const _pHead = new THREE.Vector3();
const _pPelvisLow = new THREE.Vector3();
const _pHipHi = new THREE.Vector3();
const _hipSeg = new THREE.Line3();
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _thighSegL = new THREE.Line3();
const _thighSegR = new THREE.Line3();
const _pt = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _out = new THREE.Vector3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();
const _target = new THREE.Vector3();
const _segL = new THREE.Line3();
const _segR = new THREE.Line3();
const _pR = new THREE.Vector3();
const _pL = new THREE.Vector3();
const _bestPL = new THREE.Vector3();
const _bestPR = new THREE.Vector3();
const _pushR = new THREE.Vector3();
const _pushL = new THREE.Vector3();
const _livePt = new THREE.Vector3();
const _targetL = new THREE.Vector3();

export function scenarioAntiClip(ctx: AntiClipContext) {
  const { person, shoulderSpan, hipSpan, t } = ctx;
  const minHeadDist = Math.max(0.145, shoulderSpan * 0.34);
  const minThighDist = Math.max(0.14, hipSpan * 0.76);
  const minPelvisDist = Math.max(0.145, hipSpan * 0.78);
  const minHipRad = Math.max(0.215, hipSpan * 1.22);
  const minForearmGap = 0.088;
  const minTipOppForeGap = 0.056;
  const minOppHandTipGap = 0.054;

  const head = person.getObjectByName("mixamorigHead");
  const thighL = person.getObjectByName("mixamorigLeftUpLeg");
  const legL = person.getObjectByName("mixamorigLeftLeg");
  const thighR = person.getObjectByName("mixamorigRightUpLeg");
  const legR = person.getObjectByName("mixamorigRightLeg");
  const armL = person.getObjectByName("mixamorigLeftArm");
  const elL = person.getObjectByName("mixamorigLeftForeArm");
  const handL = person.getObjectByName("mixamorigLeftHand");
  const armR = person.getObjectByName("mixamorigRightArm");
  const elR = person.getObjectByName("mixamorigRightForeArm");
  const handR = person.getObjectByName("mixamorigRightHand");
  if (!head || !thighL || !legL || !thighR || !legR) return;

  const gatherHandProbes = (side: "Left" | "Right", hand: THREE.Object3D) => {
    const out: THREE.Object3D[] = [hand];
    for (const suf of TIP_SUFFIXES) {
      const bone = person.getObjectByName(`mixamorig${side}Hand${suf}`);
      if (bone) out.push(bone);
    }
    return out;
  };

  const sideRigs = (["Left", "Right"] as const)
    .map((side) => {
      const arm = side === "Left" ? armL : armR;
      const forearm = side === "Left" ? elL : elR;
      const hand = side === "Left" ? handL : handR;
      if (!arm || !forearm || !hand) return null;
      return {
        side,
        ownSign: side === "Left" ? 1 : -1,
        arm,
        forearm,
        hand,
        handProbes: gatherHandProbes(side, hand),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const leftProbes = sideRigs.find((r) => r.side === "Left")?.handProbes ?? [];
  const rightProbes = sideRigs.find((r) => r.side === "Right")?.handProbes ?? [];
  const thighSegs = [_thighSegL, _thighSegR];
  const leftPosCache = leftProbes.map(() => new THREE.Vector3());
  const rightPosCache = rightProbes.map(() => new THREE.Vector3());

  for (let iter = 0; iter < 8; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    relativePos(person, head, _pHead);
    _pPelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.08);
    _pHipHi.copy(torso.hips).addScaledVector(torso.up, 0.08);
    _hipSeg.set(_pPelvisLow, _pHipHi);
    relativePos(person, thighL, _pA);
    relativePos(person, legL, _pB);
    _thighSegL.set(_pA, _pB);
    relativePos(person, thighR, _pA);
    relativePos(person, legR, _pB);
    _thighSegR.set(_pA, _pB);

    let moved = false;

    for (const rig of sideRigs) {
      const { ownSign, arm, forearm, hand, handProbes } = rig;

      const worst: {
        need: number;
        kind: "head" | "thigh" | "hip";
        bone: THREE.Object3D | null;
        foreFrac: number;
      } = {
        need: 0,
        kind: "thigh",
        bone: null,
        foreFrac: -1,
      };

      const evalProbe = (pt: THREE.Vector3, bone: THREE.Object3D | null, foreFrac: number) => {
        const dHead = pt.distanceTo(_pHead);
        if (dHead < minHeadDist) {
          const need = minHeadDist - dHead;
          if (need > worst.need) {
            worst.need = need;
            _worstPt.copy(pt);
            worst.kind = "head";
            worst.bone = bone;
            worst.foreFrac = foreFrac;
            _out.subVectors(pt, _pHead);
            if (_out.lengthSq() < 1e-6) _out.copy(torso.fwd);
            else _out.normalize();
            _worstPush.copy(_out).addScaledVector(torso.fwd, 0.45).normalize();
          }
        }

        const dPelvis = pt.distanceTo(_pPelvisLow);
        if (dPelvis < minPelvisDist) {
          const need = minPelvisDist - dPelvis;
          if (need > worst.need) {
            worst.need = need;
            _worstPt.copy(pt);
            worst.kind = "thigh";
            worst.bone = bone;
            worst.foreFrac = foreFrac;
            _worstPush
              .copy(torso.left)
              .multiplyScalar(ownSign * 0.78)
              .addScaledVector(torso.fwd, 0.42)
              .addScaledVector(torso.up, 0.35)
              .normalize();
          }
        }

        _hipSeg.closestPointToPoint(pt, true, _closest);
        _diff.subVectors(pt, _closest);
        const dHip = _diff.length();
        if (dHip < minHipRad) {
          const dFwd = _diff.dot(torso.fwd);
          const hipGate = 1 - THREE.MathUtils.smoothstep(dFwd, 0.06, 0.16);
          const need = (minHipRad - dHip) * hipGate;
          if (need > worst.need) {
            worst.need = need;
            _worstPt.copy(pt);
            worst.kind = "hip";
            worst.bone = bone;
            worst.foreFrac = foreFrac;
            const dSide = _diff.dot(torso.left);
            _out
              .copy(torso.left)
              .multiplyScalar(dSide)
              .addScaledVector(torso.fwd, dFwd);
            if (_out.lengthSq() > 1e-6) _out.normalize();
            else _out.copy(torso.left).multiplyScalar(ownSign);
            _worstPush
              .copy(_out)
              .addScaledVector(torso.left, ownSign * 0.25)
              .normalize();
          }
        }

        for (const seg of thighSegs) {
          seg.closestPointToPoint(pt, true, _closest);
          _diff.subVectors(pt, _closest);
          const d = _diff.length();
          if (d < minThighDist) {
            const need = minThighDist - d;
            if (need > worst.need) {
              worst.need = need;
              _worstPt.copy(pt);
              worst.kind = "thigh";
              worst.bone = bone;
              worst.foreFrac = foreFrac;
              if (_diff.lengthSq() > 1e-6) _out.copy(_diff).normalize();
              else _out.copy(torso.left).multiplyScalar(ownSign);
              _worstPush
                .copy(_out)
                .multiplyScalar(0.35)
                .addScaledVector(torso.left, ownSign * 0.72)
                .addScaledVector(torso.up, 0.46)
                .addScaledVector(torso.fwd, 0.38)
                .normalize();
            }
          }
        }
      };

      for (const bone of handProbes) {
        relativePos(person, bone, _pt);
        evalProbe(_pt, bone, -1);
      }
      relativePos(person, forearm, _pA);
      relativePos(person, hand, _pB);
      _pt.copy(_pA).lerp(_pB, 0.55);
      evalProbe(_pt, null, 0.55);
      _pt.copy(_pA).lerp(_pB, 0.78);
      evalProbe(_pt, null, 0.78);

      if (worst.need > 0.002) {
        const ramp = Math.min(1, worst.need / 0.018);
        _target.copy(_worstPt).addScaledVector(_worstPush, worst.need + 0.008 * ramp);
        rotateJointToward(person, arm, _worstPt, _target, 0.82 * ramp);
        if (
          worst.kind === "thigh" ||
          (worst.kind === "hip" && (worst.bone !== null || worst.foreFrac >= 0.78))
        ) {
          person.updateMatrixWorld(true);
          if (worst.foreFrac >= 0) {
            relativePos(person, forearm, _pA);
            relativePos(person, hand, _pB);
            _livePt.copy(_pA).lerp(_pB, worst.foreFrac);
          } else if (worst.bone) {
            relativePos(person, worst.bone, _livePt);
          } else {
            _livePt.copy(_worstPt);
          }
          rotateJointToward(
            person,
            forearm,
            _livePt,
            _target,
            (worst.kind === "hip" ? 0.32 : 0.42) * ramp,
          );
        }
        moved = true;
      }
    }

    if (armL && elL && handL && armR && elR && handR) {
      person.updateMatrixWorld(true);
      relativePos(person, elL, _pA);
      relativePos(person, handL, _pB);
      _segL.set(_pA, _pB);
      relativePos(person, elR, _pA);
      relativePos(person, handR, _pB);
      _segR.set(_pA, _pB);

      let worstInterNeed = 0;
      let worstIsHandPair = false;
      let worstRightBone: THREE.Object3D | null = null;
      let worstRightFrac = -1;

      for (let i = 0; i <= 6; i++) {
        _segR.at(i / 6, _pR);
        _segL.closestPointToPoint(_pR, true, _pL);
        const d = _pR.distanceTo(_pL);
        if (d < minForearmGap) {
          const need = minForearmGap - d;
          if (need > worstInterNeed) {
            worstInterNeed = need;
            _bestPR.copy(_pR);
            _bestPL.copy(_pL);
            worstIsHandPair = false;
            worstRightBone = null;
            worstRightFrac = i / 6;
          }
        }
      }

      for (let i = 0; i < leftProbes.length; i++) {
        relativePos(person, leftProbes[i]!, leftPosCache[i]!);
      }
      for (let i = 0; i < rightProbes.length; i++) {
        relativePos(person, rightProbes[i]!, rightPosCache[i]!);
      }

      for (let i = 0; i < leftPosCache.length; i++) {
        const pl = leftPosCache[i]!;
        const tR = _segR.closestPointToPointParameter(pl, true);
        _segR.at(tR, _pR);
        const d = pl.distanceTo(_pR);
        if (d < minTipOppForeGap) {
          const need = minTipOppForeGap - d;
          if (need > worstInterNeed) {
            worstInterNeed = need;
            _bestPL.copy(pl);
            _bestPR.copy(_pR);
            worstIsHandPair = true;
            worstRightBone = null;
            worstRightFrac = tR;
          }
        }
      }

      for (let i = 0; i < rightPosCache.length; i++) {
        const pr = rightPosCache[i]!;
        _segL.closestPointToPoint(pr, true, _pL);
        const d = pr.distanceTo(_pL);
        if (d < minTipOppForeGap) {
          const need = minTipOppForeGap - d;
          if (need > worstInterNeed) {
            worstInterNeed = need;
            _bestPR.copy(pr);
            _bestPL.copy(_pL);
            worstIsHandPair = true;
            worstRightBone = rightProbes[i]!;
            worstRightFrac = -1;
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
            if (need > worstInterNeed) {
              worstInterNeed = need;
              _bestPL.copy(pl);
              _bestPR.copy(pr);
              worstIsHandPair = true;
              worstRightBone = rightProbes[j]!;
              worstRightFrac = -1;
            }
          }
        }
      }

      if (worstInterNeed > 0.0015) {
        const ramp = Math.min(1, worstInterNeed / 0.016);
        const step = worstInterNeed + 0.007 * ramp;
        _pushR
          .copy(torso.fwd)
          .multiplyScalar(0.86)
          .addScaledVector(torso.up, 0.28)
          .addScaledVector(torso.left, -0.22)
          .normalize();
        _pushL
          .copy(torso.fwd)
          .multiplyScalar(-0.36)
          .addScaledVector(torso.left, 0.72)
          .addScaledVector(torso.up, -0.18)
          .normalize();
        _target.copy(_bestPR).addScaledVector(_pushR, step * 0.78);
        _targetL.copy(_bestPL).addScaledVector(_pushL, step * 0.45);
        rotateJointToward(person, armR, _bestPR, _target, 0.8 * ramp);
        if (worstIsHandPair) {
          person.updateMatrixWorld(true);
          if (worstRightBone) {
            relativePos(person, worstRightBone, _livePt);
          } else {
            relativePos(person, elR, _pA);
            relativePos(person, handR, _pB);
            _livePt.copy(_pA).lerp(_pB, worstRightFrac);
          }
          rotateJointToward(person, elR, _livePt, _target, 0.35 * ramp);
        }
        rotateJointToward(person, armL, _bestPL, _targetL, 0.62 * ramp);
        solveFullArmTorsoClearance(person, "Left", {
          shoulderSpan,
          hipSpan,
          iterations: 4,
        });
        solveFullArmTorsoClearance(person, "Right", {
          shoulderSpan,
          hipSpan,
          extraFrontOffset: windowWeight(t, 1.84, 2.34, 0.06, 0.06) * 0.018,
          iterations: 4,
        });
        moved = true;
      }
    }

    if (!moved) break;
  }
}

export function scenarioFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = SCENARIO_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const raw = Math.abs(u - center);
    const d = Math.min(raw, 1 - raw);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const groove = Math.sin(u * Math.PI * 16) ** 2;
  const mouthSwipe = pulse(0.47, 0.07);
  const sidePunch = pulse(0.65, 0.08);
  const kickFinale = pulse(0.89, 0.07);
  const peak = Math.max(mouthSwipe, sidePunch, kickFinale);

  const smile = Math.min(0.84, 0.36 + 0.14 * groove + 0.24 * peak);
  const smirkR = 0.16 * mouthSwipe + 0.12 * kickFinale;
  const cheek = smile * 0.5;
  const browUp = Math.min(0.78, 0.14 + 0.16 * groove + 0.38 * peak);

  return {
    mouthSmileLeft: THREE.MathUtils.clamp(smile - smirkR * 0.35, 0, 1),
    mouthSmileRight: THREE.MathUtils.clamp(smile + smirkR, 0, 1),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: THREE.MathUtils.clamp(0.18 + 0.14 * mouthSwipe + 0.1 * kickFinale, 0, 1),
    eyeSquintRight: THREE.MathUtils.clamp(0.18 + 0.12 * peak, 0, 1),
    jawOpen: THREE.MathUtils.clamp(0.03 + 0.06 * groove + 0.14 * kickFinale, 0, 1),
    browInnerUp: browUp * 0.46,
    browOuterUpLeft: browUp * 0.62,
    browOuterUpRight: Math.min(0.86, browUp * 0.68 + 0.18 * mouthSwipe),
  };
}

export const SCENARIO_DANCE: FortniteDanceDefinition = {
  id: "scenario",
  name: "Scenario",
  clipName: "Fortnite_Scenario",
  description:
    "Smooth IKONIK K-pop footwork groove, chest cross palm flare, face-swipe pose, side punch, 360 spin, and one-leg kick-hop",
  loop: true,
  bpm: 118,
  credit: SCENARIO_CREDIT,
  data: SCENARIO_DATA,
  clavicleScale: 0.45,
  handTimelineL: SCENARIO_HAND_TIMELINE_L,
  handTimelineR: SCENARIO_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    fullArmTorsoClearance: true,
    legClearance: true,
    minKneeGapScale: 1.15,
    minShinGapScale: 0.72,
    maxStepDeg: 50,
    crossedArms: [{ start: 1.84, end: 2.34, frontSide: "Right", fadeIn: 0.06, fadeOut: 0.06 }],
    rightFrontOffset: (t) => windowWeight(t, 1.84, 2.34, 0.06, 0.06) * 0.018,
  },
  antiClip: scenarioAntiClip,
  face: scenarioFace,
};

export default SCENARIO_DANCE;
