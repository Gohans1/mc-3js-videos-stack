import * as THREE from "three";

import { HAND_POSES, relativePos } from "../hands";
import { computeTorsoFrame, rotateJointToward, solveFullArmTorsoClearance } from "../solvers";
import type {
  AntiClipContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandPose,
  HandTimeline,
} from "../types";
import { FRESH_DATA } from "./fresh-data";

export const FRESH_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Fresh",
  source: "fortnite_emotes_v2.mdl (@Emote_Fresh)",
  author: "Kodua / Franc1sco (Epic Games Fortnite port)",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended/blob/master/models/player/custom_player/kodua/fortnite_emotes_v2.mdl",
  license: "GPL-3.0",
} as const;

const CARLTON_TUCK: HandPose = {
  index: 0.82,
  middle: 0.86,
  ring: 0.9,
  pinky: 0.92,
  thumb: 0.6,
  wristRelax: 0.68,
};

export const FRESH_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.2, HAND_POSES.LOOSE],
  [0.65, HAND_POSES.OPEN],
  [1.05, HAND_POSES.JAZZ],
  [1.3, HAND_POSES.LOOSE],
  [1.85, HAND_POSES.OPEN],
  [2.3, HAND_POSES.JAZZ],
  [2.55, HAND_POSES.OPEN],
  [2.85, CARLTON_TUCK],
  [4.35, CARLTON_TUCK],
  [4.85, HAND_POSES.LOOSE],
  [5.25, HAND_POSES.LOOSE],
  [5.85, HAND_POSES.OPEN],
  [6.15, HAND_POSES.JAZZ],
  [6.45, HAND_POSES.LOOSE],
  [7.05, HAND_POSES.OPEN],
  [7.4, HAND_POSES.JAZZ],
  [7.65, HAND_POSES.LOOSE],
  [7.95, CARLTON_TUCK],
  [9.65, CARLTON_TUCK],
  [10.133, HAND_POSES.LOOSE],
];

export const FRESH_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.2, HAND_POSES.OPEN],
  [0.55, HAND_POSES.JAZZ],
  [0.95, HAND_POSES.LOOSE],
  [1.4, HAND_POSES.OPEN],
  [1.75, HAND_POSES.JAZZ],
  [2.15, HAND_POSES.LOOSE],
  [2.5, HAND_POSES.OPEN],
  [2.85, CARLTON_TUCK],
  [4.35, CARLTON_TUCK],
  [4.85, HAND_POSES.LOOSE],
  [5.2, HAND_POSES.OPEN],
  [5.6, HAND_POSES.JAZZ],
  [6.0, HAND_POSES.LOOSE],
  [6.45, HAND_POSES.OPEN],
  [6.85, HAND_POSES.JAZZ],
  [7.25, HAND_POSES.LOOSE],
  [7.65, HAND_POSES.LOOSE],
  [7.95, CARLTON_TUCK],
  [9.65, CARLTON_TUCK],
  [10.133, HAND_POSES.LOOSE],
];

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

const BILATERAL_HAND_SUFFIXES = [
  "",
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

const _segD1 = new THREE.Vector3();
const _segD2 = new THREE.Vector3();
const _segR = new THREE.Vector3();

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

function solveFreshSkullClearance(person: THREE.Object3D, shoulderSpan: number): boolean {
  const head = person.getObjectByName("mixamorigHead");
  const spine2 = person.getObjectByName("mixamorigSpine2");
  if (!head || !spine2) return false;

  const skullRadius = Math.max(0.128, shoulderSpan * 0.305);
  const foreRadius = Math.max(0.108, shoulderSpan * 0.26);
  const softMargin = 0.032;
  const skullPos = new THREE.Vector3();
  const skullUp = new THREE.Vector3();
  const skullTop = new THREE.Vector3();
  const skullSeg = new THREE.Line3();
  const closest = new THREE.Vector3();
  const probePt = new THREE.Vector3();
  const pushDir = new THREE.Vector3();
  let movedAny = false;

  for (const side of ["Left", "Right"] as const) {
    const arm = person.getObjectByName(`mixamorig${side}Arm`);
    const forearm = person.getObjectByName(`mixamorig${side}ForeArm`);
    const hand = person.getObjectByName(`mixamorig${side}Hand`);
    if (!arm || !forearm || !hand) continue;

    const probes: { bone: THREE.Object3D; r: number; preferForearm: boolean }[] = [];
    for (const suffix of SKULL_HAND_SUFFIXES) {
      const bone = person.getObjectByName(`mixamorig${side}Hand${suffix}`);
      if (bone) probes.push({ bone, r: skullRadius, preferForearm: true });
    }
    probes.push({ bone: forearm, r: foreRadius, preferForearm: false });

    for (let iter = 0; iter < 5; iter++) {
      person.updateMatrixWorld(true);
      relativePos(person, head, skullPos);
      relativePos(person, spine2, skullUp);
      skullUp.subVectors(skullPos, skullUp).normalize();
      skullTop.copy(skullPos).addScaledVector(skullUp, 0.14);
      skullSeg.set(skullPos, skullTop);

      let worstPushAmt = 0;
      let worstBone: THREE.Object3D | null = null;
      let worstPreferFore = true;
      const worstPt = new THREE.Vector3();
      const worstPush = new THREE.Vector3();

      for (const pr of probes) {
        relativePos(person, pr.bone, probePt);
        skullSeg.closestPointToPoint(probePt, true, closest);
        pushDir.subVectors(probePt, closest);
        const dist = pushDir.length();
        if (dist < pr.r + softMargin) {
          const pen = Math.max(0, pr.r - dist);
          const ramp = THREE.MathUtils.smoothstep(pr.r + softMargin - dist, 0, softMargin);
          const pushAmt = pen + ramp * 0.012;
          if (pushAmt > worstPushAmt) {
            worstPushAmt = pushAmt;
            worstBone = pr.bone;
            worstPreferFore = pr.preferForearm;
            worstPt.copy(probePt);
            if (dist > 1e-4) worstPush.copy(pushDir).divideScalar(dist);
            else worstPush.set(0, 0, 1);
          }
        }
      }

      if (worstPushAmt <= 0.002 || !worstBone) break;
      const torso = computeTorsoFrame(person);
      const ownSign = side === "Left" ? 1 : -1;
      if (torso) {
        const dFwd = worstPt.clone().sub(skullPos).dot(torso.fwd);
        const fwdWeight = THREE.MathUtils.smoothstep(dFwd, -0.02, 0.06);
        worstPush
          .addScaledVector(torso.fwd, 0.55 * fwdWeight)
          .addScaledVector(torso.left, ownSign * 0.45)
          .addScaledVector(skullUp, 0.25 * (1 - fwdWeight))
          .normalize();
      } else {
        worstPush.addScaledVector(skullUp, 0.3).normalize();
      }
      const target = worstPt.clone().addScaledVector(worstPush, worstPushAmt);
      if (worstPreferFore) {
        rotateJointToward(person, arm, worstPt, target, 0.72);
        person.updateMatrixWorld(true);
        rotateJointToward(person, forearm, relativePos(person, worstBone), target, 0.35);
      } else {
        rotateJointToward(person, arm, worstPt, target, 0.8);
      }
      movedAny = true;
    }
  }
  return movedAny;
}

function solveFreshBilateralArms(
  person: THREE.Object3D,
  shoulderSpan: number,
  hipSpan: number,
) {
  const armL = person.getObjectByName("mixamorigLeftArm");
  const elL = person.getObjectByName("mixamorigLeftForeArm");
  const haL = person.getObjectByName("mixamorigLeftHand");
  const armR = person.getObjectByName("mixamorigRightArm");
  const elR = person.getObjectByName("mixamorigRightForeArm");
  const haR = person.getObjectByName("mixamorigRightHand");
  if (!armL || !elL || !haL || !armR || !elR || !haR) return;

  const bonesL: THREE.Object3D[] = [];
  const bonesR: THREE.Object3D[] = [];
  for (const suffix of BILATERAL_HAND_SUFFIXES) {
    const bL = person.getObjectByName(`mixamorigLeftHand${suffix}`);
    if (bL) bonesL.push(bL);
    const bR = person.getObjectByName(`mixamorigRightHand${suffix}`);
    if (bR) bonesR.push(bR);
  }

  const minForeFore = 0.07;
  const softForeFore = 0.014;
  const minHandFore = 0.057;
  const softHandFore = 0.014;
  const minHandHand = 0.049;
  const softHandHand = 0.012;

  const pElL = new THREE.Vector3();
  const pHaL = new THREE.Vector3();
  const pElR = new THREE.Vector3();
  const pHaR = new THREE.Vector3();
  const candL = new THREE.Vector3();
  const candR = new THREE.Vector3();
  const segL = new THREE.Line3();
  const segR = new THREE.Line3();
  const sep = new THREE.Vector3();
  const handSep = new THREE.Vector3();
  const pushL = new THREE.Vector3();
  const pushR = new THREE.Vector3();
  const tgtL = new THREE.Vector3();
  const tgtR = new THREE.Vector3();
  const worstPL = new THREE.Vector3();
  const worstPR = new THREE.Vector3();

  for (let iter = 0; iter < 16; iter++) {
    person.updateMatrixWorld(true);
    const torso = computeTorsoFrame(person);
    if (!torso) return;

    relativePos(person, elL, pElL);
    relativePos(person, haL, pHaL);
    relativePos(person, elR, pElR);
    relativePos(person, haR, pHaR);
    segL.set(pElL, pHaL);
    segR.set(pElR, pHaR);

    const ptsL = bonesL.map((b) => relativePos(person, b));
    const ptsR = bonesR.map((b) => relativePos(person, b));

    let worstPushAmt = 0;
    let worstBoneL: THREE.Object3D | null = null;
    let worstBoneR: THREE.Object3D | null = null;
    let worstPreferForeL = false;
    let worstPreferForeR = false;

    const consider = (
      pL: THREE.Vector3,
      pR: THREE.Vector3,
      dist: number,
      targetGap: number,
      softMargin: number,
      boneL: THREE.Object3D | null,
      boneR: THREE.Object3D | null,
      preferForeL: boolean,
      preferForeR: boolean,
    ) => {
      if (dist >= targetGap + softMargin) return;
      const pen = Math.max(0, targetGap - dist);
      const ramp = THREE.MathUtils.smoothstep(targetGap + softMargin - dist, 0, softMargin);
      const pushAmt = pen + ramp * 0.005;
      if (pushAmt > worstPushAmt) {
        worstPushAmt = pushAmt;
        worstPL.copy(pL);
        worstPR.copy(pR);
        worstBoneL = boneL;
        worstBoneR = boneR;
        worstPreferForeL = preferForeL;
        worstPreferForeR = preferForeR;
      }
    };

    const dFore = closestPointsOnSegments(pElL, pHaL, pElR, pHaR, candL, candR);
    consider(candL, candR, dFore, minForeFore, softForeFore, null, null, false, false);

    for (let i = 0; i < ptsL.length; i++) {
      const pL = ptsL[i]!;
      segR.closestPointToPoint(pL, true, candR);
      consider(
        pL,
        candR,
        pL.distanceTo(candR),
        minHandFore,
        softHandFore,
        bonesL[i]!,
        null,
        true,
        false,
      );
    }

    for (let j = 0; j < ptsR.length; j++) {
      const pR = ptsR[j]!;
      segL.closestPointToPoint(pR, true, candL);
      consider(
        candL,
        pR,
        candL.distanceTo(pR),
        minHandFore,
        softHandFore,
        null,
        bonesR[j]!,
        false,
        true,
      );
    }

    for (let i = 0; i < ptsL.length; i++) {
      const pL = ptsL[i]!;
      for (let j = 0; j < ptsR.length; j++) {
        const pR = ptsR[j]!;
        consider(
          pL,
          pR,
          pL.distanceTo(pR),
          minHandHand,
          softHandHand,
          bonesL[i]!,
          bonesR[j]!,
          true,
          true,
        );
      }
    }

    if (worstPushAmt <= 0.0015) break;

    handSep.subVectors(pHaR, pHaL);
    if (handSep.lengthSq() < 1e-6) {
      handSep.subVectors(pElR, pElL);
    }
    if (handSep.lengthSq() > 1e-8) handSep.normalize();
    else handSep.copy(torso.left).negate();

    sep.subVectors(worstPR, worstPL);
    if (sep.lengthSq() < 1e-8) {
      sep.copy(handSep);
    } else {
      sep.normalize();
      const align = sep.dot(handSep);
      if (align < 0.35) {
        const blend = THREE.MathUtils.smoothstep(0.35 - align, 0, 0.7);
        sep.lerp(handSep, blend);
        if (sep.lengthSq() < 1e-6) sep.copy(handSep);
        else sep.normalize();
      }
    }

    pushR.copy(sep);
    pushL.copy(sep).negate();

    const rFwd = pushR.dot(torso.fwd);
    const lFwd = -rFwd;
    if (rFwd < 0) {
      pushR.addScaledVector(torso.fwd, -rFwd);
      pushL.addScaledVector(torso.fwd, -rFwd * 0.75);
    }
    if (lFwd < 0) {
      pushL.addScaledVector(torso.fwd, -lFwd);
      pushR.addScaledVector(torso.fwd, -lFwd * 0.75);
    }

    pushL.addScaledVector(torso.left, 0.28).normalize();
    pushR.addScaledVector(torso.left, -0.28).normalize();

    const wR = 0.5 + 0.2 * Math.tanh(rFwd * 3);
    const wL = 1 - wR;
    const stepAmt = worstPushAmt + 0.004;

    tgtL.copy(worstPL).addScaledVector(pushL, stepAmt * wL);
    tgtR.copy(worstPR).addScaledVector(pushR, stepAmt * wR);

    rotateJointToward(person, armL, worstPL, tgtL, 0.7);
    rotateJointToward(person, armR, worstPR, tgtR, 0.7);
    person.updateMatrixWorld(true);

    if (worstPreferForeL && worstBoneL) {
      rotateJointToward(person, elL, relativePos(person, worstBoneL), tgtL, 0.35);
    } else {
      const liveL = relativePos(person, elL).lerp(relativePos(person, haL), 0.6);
      rotateJointToward(person, elL, liveL, tgtL, 0.2);
    }
    if (worstPreferForeR && worstBoneR) {
      rotateJointToward(person, elR, relativePos(person, worstBoneR), tgtR, 0.35);
    } else {
      const liveR = relativePos(person, elR).lerp(relativePos(person, haR), 0.6);
      rotateJointToward(person, elR, liveR, tgtR, 0.2);
    }

    solveFullArmTorsoClearance(person, "Left", { shoulderSpan, hipSpan, iterations: 8 });
    solveFullArmTorsoClearance(person, "Right", { shoulderSpan, hipSpan, iterations: 8 });
  }
}

export function freshAntiClip(ctx: AntiClipContext) {
  const { person, shoulderSpan, hipSpan } = ctx;
  solveFreshSkullClearance(person, shoulderSpan);
  solveFreshBilateralArms(person, shoulderSpan, hipSpan);
  if (solveFreshSkullClearance(person, shoulderSpan)) {
    solveFullArmTorsoClearance(person, "Left", { shoulderSpan, hipSpan, iterations: 8 });
    solveFullArmTorsoClearance(person, "Right", { shoulderSpan, hipSpan, iterations: 8 });
    solveFreshBilateralArms(person, shoulderSpan, hipSpan);
  }
}

export function freshFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = FRESH_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const raw = Math.abs(u - center);
    const d = Math.min(raw, 1 - raw);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const groove = Math.sin(u * Math.PI * 16) ** 2;
  const swing1 = pulse(0.1, 0.08);
  const swing2 = pulse(0.22, 0.08);
  const groove1 = pulse(0.36, 0.09);
  const swing3 = pulse(0.58, 0.09);
  const swing4 = pulse(0.71, 0.08);
  const groove2 = pulse(0.88, 0.09);

  const peak = Math.max(swing1, swing2, groove1, swing3, swing4, groove2);
  const smile = Math.min(0.94, 0.6 + 0.14 * groove + 0.22 * peak);
  const cheek = smile * 0.58;
  const browUp = Math.min(0.86, 0.18 + 0.14 * groove + 0.42 * peak);
  const cheerOpen = Math.max(swing1, swing2, swing3, swing4);

  return {
    mouthSmileLeft: THREE.MathUtils.clamp(smile, 0, 1),
    mouthSmileRight: THREE.MathUtils.clamp(smile + 0.04 * groove, 0, 1),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: THREE.MathUtils.clamp(0.22 + 0.14 * peak, 0, 1),
    eyeSquintRight: THREE.MathUtils.clamp(0.22 + 0.14 * peak, 0, 1),
    jawOpen: THREE.MathUtils.clamp(0.12 + 0.1 * groove + 0.22 * cheerOpen, 0, 1),
    browInnerUp: browUp * 0.5,
    browOuterUpLeft: browUp * 0.72,
    browOuterUpRight: browUp * 0.72,
  };
}

export const FRESH_DANCE: FortniteDanceDefinition = {
  id: "fresh",
  name: "Fresh",
  clipName: "Fortnite_Fresh",
  description:
    "Iconic Carlton-style joyful swinging arm arcs, wide heel-toe sidesteps, and rhythmic chest-pump hip grooves",
  loop: true,
  bpm: 95,
  credit: FRESH_CREDIT,
  data: FRESH_DATA,
  clavicleScale: 0.45,
  handTimelineL: FRESH_HAND_TIMELINE_L,
  handTimelineR: FRESH_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    fullArmTorsoClearance: true,
    legClearance: true,
    maxStepDeg: 48,
  },
  antiClip: freshAntiClip,
  face: freshFace,
};

export default FRESH_DANCE;
