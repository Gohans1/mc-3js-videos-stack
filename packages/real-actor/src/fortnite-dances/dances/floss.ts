import * as THREE from "three";

import { constHandTimeline, HAND_POSES, relativePos } from "../hands";
import { computeTorsoFrame, rotateJointToward } from "../solvers";
import type {
  AntiClipContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";
import { FLOSS_DATA } from "./floss-data";

export const FLOSS_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Floss",
  source: "Fortnite-Emotes-Extended (fortnite_emotes_v2.mdl @Emote_FlossDance)",
  author: "Franc1sco / Kodua",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended/blob/master/models/player/custom_player/kodua/fortnite_emotes_v2.mdl",
  license: "GPL-3.0",
} as const;

export const FLOSS_HAND_TIMELINE_L: HandTimeline = constHandTimeline(HAND_POSES.FIST);

export const FLOSS_HAND_TIMELINE_R: HandTimeline = constHandTimeline(HAND_POSES.FIST);

type FlossProbe =
  | { kind: "bone"; bone: THREE.Object3D; pad: number; preferForearm: boolean }
  | { kind: "upperFrac"; frac: number; pad: number; preferForearm: boolean }
  | { kind: "foreFrac"; frac: number; pad: number; preferForearm: boolean };

const _pt = new THREE.Vector3();
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _off = new THREE.Vector3();
const _pelvisLow = new THREE.Vector3();
const _pelvisAxis = new THREE.Line3();
const _worstPt = new THREE.Vector3();
const _worstPush = new THREE.Vector3();
const _target = new THREE.Vector3();
const _livePt = new THREE.Vector3();
const _elPos = new THREE.Vector3();
const _haPos = new THREE.Vector3();

function sampleFlossProbe(
  person: THREE.Object3D,
  arm: THREE.Object3D,
  forearm: THREE.Object3D,
  hand: THREE.Object3D,
  pr: FlossProbe,
  out: THREE.Vector3,
): THREE.Vector3 {
  if (pr.kind === "bone") return relativePos(person, pr.bone, out);
  if (pr.kind === "upperFrac") {
    relativePos(person, arm, _pA);
    relativePos(person, forearm, _pB);
    return out.copy(_pA).lerp(_pB, pr.frac);
  }
  relativePos(person, forearm, _pA);
  relativePos(person, hand, _pB);
  return out.copy(_pA).lerp(_pB, pr.frac);
}

function solveFlossSideClearance(ctx: AntiClipContext, side: "Left" | "Right") {
  const { person, shoulderSpan, hipSpan } = ctx;
  const arm = person.getObjectByName(`mixamorig${side}Arm`);
  const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
  const hand = person.getObjectByName(`mixamorig${side}Hand`);
  const mid2 = person.getObjectByName(`mixamorig${side}HandMiddle2`);
  const idx2 = person.getObjectByName(`mixamorig${side}HandIndex2`);
  if (!arm || !forearm || !hand) return;

  const probes: FlossProbe[] = [
    { kind: "upperFrac", frac: 0.5, pad: 0.038, preferForearm: false },
    { kind: "upperFrac", frac: 0.75, pad: 0.042, preferForearm: false },
    { kind: "bone", bone: forearm, pad: 0.048, preferForearm: false },
    { kind: "foreFrac", frac: 0.25, pad: 0.048, preferForearm: false },
    { kind: "foreFrac", frac: 0.55, pad: 0.05, preferForearm: false },
    { kind: "foreFrac", frac: 0.78, pad: 0.05, preferForearm: true },
    { kind: "bone", bone: hand, pad: 0.052, preferForearm: true },
    ...(mid2 ? [{ kind: "bone" as const, bone: mid2, pad: 0.044, preferForearm: true }] : []),
    ...(idx2 ? [{ kind: "bone" as const, bone: idx2, pad: 0.044, preferForearm: true }] : []),
  ];

  const ownSign = side === "Left" ? 1 : -1;

  for (let iter = 0; iter < 12; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    _pelvisLow.copy(torso.hips).addScaledVector(torso.up, -0.1);
    _pelvisAxis.set(_pelvisLow, torso.spine2);
    const torsoH = torso.spine2.distanceTo(torso.hips);

    relativePos(person, forearm, _elPos);
    relativePos(person, hand, _haPos);
    const elFwd = _off.subVectors(_elPos, torso.spine2).dot(torso.fwd);
    const haFwd = _off.subVectors(_haPos, torso.hips).dot(torso.fwd);
    const distalFwd = 0.6 * haFwd + 0.4 * elFwd - 0.02;
    const swingFwdSign = distalFwd >= 0 ? 1 : -1;

    let worstPen = 0;
    let worstProbe: FlossProbe | null = null;

    for (const pr of probes) {
      sampleFlossProbe(person, arm, forearm, hand, pr, _pt);
      const yRel = _off.subVectors(_pt, torso.hips).dot(torso.up);
      if (yRel < -0.14 || yRel > torsoH + 0.12) continue;

      _pelvisAxis.closestPointToPoint(_pt, true, _closest);
      _off.subVectors(_pt, _closest);
      const hFrac = THREE.MathUtils.clamp(yRel / Math.max(0.1, torsoH), 0, 1);
      const fwdCenter = THREE.MathUtils.lerp(0.012, 0.032, hFrac);
      const dFwd = _off.dot(torso.fwd) - fwdCenter;
      const dSide = _off.dot(torso.left);
      const rFwdFront = Math.max(
        0.138,
        shoulderSpan * THREE.MathUtils.lerp(0.325, 0.365, hFrac) + pr.pad,
      );
      const rFwdBack = Math.max(
        0.175,
        Math.max(hipSpan * 0.72, shoulderSpan * 0.37) + fwdCenter + pr.pad + 0.012,
      );
      const sidePad = pr.kind === "upperFrac" ? pr.pad * 0.65 : pr.pad;
      const sideBase = dFwd < 0 ? THREE.MathUtils.lerp(0.42, 0.46, hFrac) : THREE.MathUtils.lerp(0.39, 0.43, hFrac);
      const rSide = Math.max(0.132, shoulderSpan * sideBase + sidePad);

      const rFwd = dFwd >= 0 ? rFwdFront : rFwdBack;
      const uFwd = dFwd / rFwd;
      const uSide = dSide / rSide;
      const ellip = Math.hypot(uFwd, uSide);

      if (ellip < 1.0) {
        const pen = (1.0 - ellip) * Math.max(rFwd, rSide);
        if (pen > worstPen) {
          worstPen = pen;
          worstProbe = pr;
          _worstPt.copy(_pt);
          const pushFwdSign =
            pr.kind === "upperFrac" || (pr.kind === "bone" && pr.bone === forearm)
              ? swingFwdSign
              : dFwd >= 0
                ? 1
                : -1;
          if (Math.abs(uFwd) < 0.25 && Math.abs(uSide) > 0.6) {
            const sideDir = Math.sign(dSide) || ownSign;
            _worstPush
              .copy(torso.left)
              .multiplyScalar(sideDir)
              .addScaledVector(torso.fwd, pushFwdSign * 0.45)
              .normalize();
          } else {
            const sideBias =
              Math.abs(uSide) > 0.65 ? Math.sign(uSide) * 0.28 : ownSign * 0.1;
            _worstPush
              .copy(torso.fwd)
              .multiplyScalar(pushFwdSign)
              .addScaledVector(torso.left, sideBias)
              .normalize();
          }
        }
      }
    }

    if (worstPen <= 0.002 || !worstProbe) break;

    _target.copy(_worstPt).addScaledVector(_worstPush, worstPen + 0.006);
    if (worstProbe.preferForearm && Math.abs(elFwd) > 0.04) {
      rotateJointToward(person, forearm, _worstPt, _target, 0.5);
      person.updateMatrixWorld(true);
      sampleFlossProbe(person, arm, forearm, hand, worstProbe, _livePt);
      rotateJointToward(person, arm, _livePt, _target, 0.65);
    } else {
      rotateJointToward(person, arm, _worstPt, _target, 0.72);
      if (worstProbe.preferForearm) {
        person.updateMatrixWorld(true);
        sampleFlossProbe(person, arm, forearm, hand, worstProbe, _livePt);
        rotateJointToward(person, forearm, _livePt, _target, 0.45);
      }
    }
  }
}

export function flossAntiClip(ctx: AntiClipContext) {
  solveFlossSideClearance(ctx, "Left");
  solveFlossSideClearance(ctx, "Right");
}

export function flossFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = FLOSS_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const beat = Math.sin(u * Math.PI * 6) ** 2;
  const focus = 0.05 + 0.04 * beat;

  return {
    mouthSmileLeft: 0.02,
    mouthSmileRight: 0.02,
    mouthPressLeft: 0.14 + 0.05 * beat,
    mouthPressRight: 0.14 + 0.05 * beat,
    browDownLeft: focus,
    browDownRight: focus,
    eyeSquintLeft: 0.08 + 0.04 * beat,
    eyeSquintRight: 0.08 + 0.04 * beat,
    jawOpen: 0,
  };
}

export const FLOSS_DANCE: FortniteDanceDefinition = {
  id: "floss",
  name: "Floss",
  clipName: "Fortnite_Floss",
  description:
    "Iconic Backpack Kid alternating front-and-back arm swings with rhythmic lateral hip sway, deadpan focus, and clenched fists",
  loop: true,
  bpm: 150,
  credit: FLOSS_CREDIT,
  data: FLOSS_DATA,
  clavicleScale: 0.45,
  handTimelineL: FLOSS_HAND_TIMELINE_L,
  handTimelineR: FLOSS_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 10,
    torsoClearance: false,
    legClearance: true,
  },
  antiClip: flossAntiClip,
  face: flossFace,
};

export default FLOSS_DANCE;
