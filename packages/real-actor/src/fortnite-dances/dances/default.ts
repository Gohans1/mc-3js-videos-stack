import * as THREE from "three";

import {
  FORTNITE_DANCE_ALIGN_DIRS,
  FORTNITE_DANCE_BONES,
  FORTNITE_DANCE_DURATION,
  FORTNITE_DANCE_FPS,
  FORTNITE_DANCE_FRAMES,
  FORTNITE_DANCE_HIPS_B64,
  FORTNITE_DANCE_QUATS_B64,
} from "../../fortnite-dance-data";
import { alignClapPalms, HAND_POSES, relativePos } from "../hands";
import { computeTorsoFrame, rotateJointToward, windowWeight } from "../solvers";
import type {
  ChoreographyPolishContext,
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";

export const DEFAULT_DANCE_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Default Dance (Dance Moves)",
  source: "Default Chief",
  author: "supermario11000",
  url: "https://sketchfab.com/3d-models/default-chief-b11ec17a3a9e431eb38ac1ab2b8acf4c",
  license: "CC Attribution (CC BY 4.0)",
} as const;

export const DEFAULT_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.24, HAND_POSES.OPEN],
  [0.44, HAND_POSES.OPEN],
  [0.52, HAND_POSES.FIST],
  [0.82, HAND_POSES.FIST],
  [0.92, HAND_POSES.LOOSE],
  [1.86, HAND_POSES.LOOSE],
  [1.96, HAND_POSES.JAZZ],
  [2.3, HAND_POSES.JAZZ],
  [2.36, HAND_POSES.OPEN],
  [2.52, HAND_POSES.OPEN],
  [2.6, HAND_POSES.FIST],
  [2.9, HAND_POSES.FIST],
  [3.0, HAND_POSES.LOOSE],
  [4.74, HAND_POSES.LOOSE],
  [4.86, HAND_POSES.POINT],
  [5.68, HAND_POSES.POINT],
  [5.82, HAND_POSES.TUCK],
  [6.68, HAND_POSES.TUCK],
  [6.81, HAND_POSES.LOOSE],
];

export const DEFAULT_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.24, HAND_POSES.OPEN],
  [0.44, HAND_POSES.OPEN],
  [0.52, HAND_POSES.FIST],
  [0.82, HAND_POSES.FIST],
  [0.92, HAND_POSES.LOOSE],
  [1.86, HAND_POSES.LOOSE],
  [1.96, HAND_POSES.JAZZ],
  [2.3, HAND_POSES.JAZZ],
  [2.36, HAND_POSES.OPEN],
  [2.52, HAND_POSES.OPEN],
  [2.6, HAND_POSES.FIST],
  [2.9, HAND_POSES.FIST],
  [3.0, HAND_POSES.LOOSE],
  [4.74, HAND_POSES.LOOSE],
  [4.86, HAND_POSES.FIST],
  [5.72, HAND_POSES.FIST],
  [5.84, HAND_POSES.TUCK],
  [6.68, HAND_POSES.TUCK],
  [6.81, HAND_POSES.LOOSE],
];

export function defaultDancePolish(ctx: ChoreographyPolishContext) {
  const { person, t, fingerRigL, fingerRigR } = ctx;
  person.updateMatrixWorld(true);
  const torso = computeTorsoFrame(person);
  if (!torso) return;

  const wBounce = windowWeight(t, 0.45, 0.85, 0.08, 0.14);
  if (wBounce > 0.01) {
    person.updateMatrixWorld(true);
    const maxHandY = torso.head.y + 0.01;
    for (const side of ["Left", "Right"] as const) {
      const arm = person.getObjectByName(`mixamorig${side}Arm`);
      const hand = person.getObjectByName(`mixamorig${side}Hand`);
      if (!arm || !hand) continue;
      const pHand = relativePos(person, hand);
      const ownSign = side === "Left" ? 1 : -1;
      const refTarget = torso.head
        .clone()
        .addScaledVector(torso.left, ownSign * 0.25)
        .addScaledVector(torso.up, -0.07)
        .addScaledVector(torso.fwd, 0.28);
      const target = pHand.clone().lerp(refTarget, 0.45 * wBounce);
      if (target.y > maxHandY) {
        target.y = THREE.MathUtils.lerp(target.y, maxHandY, 0.9 * wBounce);
      }
      const sideDist = target.clone().sub(torso.head).dot(torso.left) * ownSign;
      if (target.y > torso.spine2.y + 0.08 && sideDist < 0.22) {
        target.addScaledVector(torso.left, ownSign * (0.22 - sideDist) * 0.85 * wBounce);
      }
      rotateJointToward(person, arm, pHand, target, 1);
    }
  }

  const wRun = windowWeight(t, 1.08, 1.68, 0.1, 0.12);
  if (wRun > 0.01) {
    person.updateMatrixWorld(true);
    const armR = person.getObjectByName("mixamorigRightArm");
    const handR = person.getObjectByName("mixamorigRightHand");
    if (armR && handR) {
      const pHR = relativePos(person, handR);
      const fwdR = pHR.clone().sub(torso.spine).dot(torso.fwd);
      if (fwdR < 0.04) {
        const target = pHR.clone().addScaledVector(torso.fwd, (0.07 - fwdR) * wRun);
        rotateJointToward(person, armR, pHR, target, 0.9);
      }
    }
  }

  const wClap1 = windowWeight(t, 0.24, 0.49, 0.08, 0.08);
  const wClap2 = windowWeight(t, 2.28, 2.56, 0.08, 0.08);
  const wClap = Math.max(wClap1, wClap2);
  if (wClap > 0.01) {
    person.updateMatrixWorld(true);
    const armL = person.getObjectByName("mixamorigLeftArm");
    const armR = person.getObjectByName("mixamorigRightArm");
    const elL = person.getObjectByName("mixamorigLeftForeArm");
    const elR = person.getObjectByName("mixamorigRightForeArm");
    const handL = person.getObjectByName("mixamorigLeftHand");
    const handR = person.getObjectByName("mixamorigRightHand");
    const mid1L = person.getObjectByName("mixamorigLeftHandMiddle1") ?? handL;
    const mid1R = person.getObjectByName("mixamorigRightHandMiddle1") ?? handR;
    if (armL && armR && elL && elR && mid1L && mid1R) {
      const shoulderW = relativePos(person, armL).distanceTo(relativePos(person, armR));
      const needFwd = Math.max(0.24, shoulderW * 0.78);
      const maxY = wClap2 > wClap1 ? torso.head.y - 0.14 : torso.head.y - 0.16;
      for (const [arm, hand, palm] of [
        [armL, handL!, mid1L],
        [armR, handR!, mid1R],
      ] as const) {
        const pHand = relativePos(person, hand);
        const pPalm = relativePos(person, palm);
        const fwd = pHand.clone().sub(torso.spine2).dot(torso.fwd);
        const target = pPalm.clone();
        let changed = false;
        if (fwd < needFwd) {
          target.addScaledVector(torso.fwd, (needFwd - fwd) * wClap);
          changed = true;
        }
        if (pPalm.y > maxY) {
          target.y -= (pPalm.y - maxY) * 0.78 * wClap;
          changed = true;
        }
        if (changed) rotateJointToward(person, arm, pPalm, target, 0.95);
      }

      alignClapPalms(person, fingerRigL, fingerRigR, torso.left, torso.up, torso.fwd, wClap);
    }
  }

  const wCheer = windowWeight(t, 2.58, 2.94, 0.08, 0.1);
  if (wCheer > 0.01) {
    person.updateMatrixWorld(true);
    const armL = person.getObjectByName("mixamorigLeftArm");
    const handL = person.getObjectByName("mixamorigLeftHand");
    const armR = person.getObjectByName("mixamorigRightArm");
    const handR = person.getObjectByName("mixamorigRightHand");
    if (armL && handL && armR && handR) {
      const pHL = relativePos(person, handL);
      const pHR = relativePos(person, handR);
      const tL = torso.head
        .clone()
        .addScaledVector(torso.left, 0.28)
        .addScaledVector(torso.up, 0.12)
        .addScaledVector(torso.fwd, 0.16);
      const tR = torso.head
        .clone()
        .addScaledVector(torso.left, -0.28)
        .addScaledVector(torso.up, 0.12)
        .addScaledVector(torso.fwd, 0.16);
      rotateJointToward(person, armL, pHL, pHL.clone().lerp(tL, 0.55 * wCheer), 1);
      rotateJointToward(person, armR, pHR, pHR.clone().lerp(tR, 0.55 * wCheer), 1);
    }
  }

  const wFlap = windowWeight(t, 3.12, 3.54, 0.1, 0.12);
  if (wFlap > 0.01) {
    person.updateMatrixWorld(true);
    for (const side of ["Left", "Right"] as const) {
      const arm = person.getObjectByName(`mixamorig${side}Arm`);
      const hand = person.getObjectByName(`mixamorig${side}Hand`);
      if (!arm || !hand) continue;
      const pH = relativePos(person, hand);
      const ownSign = side === "Left" ? 1 : -1;
      const sideOff = pH.clone().sub(torso.spine).dot(torso.left) * ownSign;
      if (sideOff > 0.18) {
        const target = pH
          .clone()
          .addScaledVector(torso.left, -ownSign * (sideOff - 0.17) * 0.45 * wFlap)
          .addScaledVector(torso.fwd, 0.05 * wFlap);
        rotateJointToward(person, arm, pH, target, 1);
      }
    }
  }

  const wPoint = windowWeight(t, 4.78, 5.74, 0.12, 0.12);
  if (wPoint > 0.01) {
    person.updateMatrixWorld(true);
    const armR = person.getObjectByName("mixamorigRightArm");
    const handR = person.getObjectByName("mixamorigRightHand");
    if (armR && handR) {
      const pHR = relativePos(person, handR);
      const pArmR = relativePos(person, armR);
      const reach = pHR.distanceTo(pArmR);
      const desiredDir = torso.fwd
        .clone()
        .multiplyScalar(0.92)
        .addScaledVector(torso.left, -0.26)
        .addScaledVector(torso.up, 0.14)
        .normalize();
      const idealHR = pArmR.clone().addScaledVector(desiredDir, reach);
      rotateJointToward(person, armR, pHR, pHR.clone().lerp(idealHR, 0.72 * wPoint), 1);
    }

    const elL = person.getObjectByName("mixamorigLeftForeArm");
    const handL = person.getObjectByName("mixamorigLeftHand");
    if (elL && handL) {
      const pHL = relativePos(person, handL);
      const hipTarget = torso.hips
        .clone()
        .addScaledVector(torso.left, 0.19)
        .addScaledVector(torso.up, 0.06)
        .addScaledVector(torso.fwd, 0.05);
      rotateJointToward(person, elL, pHL, pHL.clone().lerp(hipTarget, 0.55 * wPoint), 1);
    }
  }
}

export function defaultDanceFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const u =
    (((safeT % FORTNITE_DANCE_DURATION) + FORTNITE_DANCE_DURATION) % FORTNITE_DANCE_DURATION) /
    FORTNITE_DANCE_DURATION;
  const pulse = (center: number, width: number) => {
    const d = Math.abs(u - center);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const clap1 = pulse(0.055, 0.05);
  const clap2 = pulse(0.365, 0.06);
  const point = pulse(0.8, 0.09);
  const finale =
    THREE.MathUtils.smoothstep(u, 0.85, 0.91) * (1 - THREE.MathUtils.smoothstep(u, 0.97, 1.0));

  const smile = Math.min(0.85, 0.42 + 0.3 * clap1 + 0.35 * clap2 + 0.2 * point + 0.15 * finale);
  const grinJaw = 0.22 * clap1 + 0.28 * clap2 + 0.1 * point;
  const cheek = smile * 0.55;
  const browUp = 0.25 * clap1 + 0.35 * clap2 + 0.45 * point;
  const smirkR = 0.22 * finale + 0.15 * point;

  return {
    mouthSmileLeft: Math.max(0, smile - smirkR * 0.35),
    mouthSmileRight: Math.min(0.92, smile + smirkR),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: 0.18 + 0.2 * finale,
    eyeSquintRight: 0.18 + 0.2 * finale,
    jawOpen: grinJaw,
    browInnerUp: browUp * 0.5,
    browOuterUpLeft: browUp * 0.6,
    browOuterUpRight: Math.min(0.8, browUp + 0.35 * finale),
  };
}

export const DEFAULT_DANCE: FortniteDanceDefinition = {
  id: "default",
  name: "Default Dance (Dance Moves)",
  clipName: "Fortnite_Default_Dance",
  description: "Iconic clap, running-man shuffle, second clap cheer, finger-gun point and crossed-arms finale",
  loop: true,
  bpm: 112,
  credit: DEFAULT_DANCE_CREDIT,
  data: {
    fps: FORTNITE_DANCE_FPS,
    frames: FORTNITE_DANCE_FRAMES,
    duration: FORTNITE_DANCE_DURATION,
    bones: FORTNITE_DANCE_BONES,
    alignDirs: FORTNITE_DANCE_ALIGN_DIRS,
    quatsB64: FORTNITE_DANCE_QUATS_B64,
    hipsB64: FORTNITE_DANCE_HIPS_B64,
  },
  clavicleScale: 0.45,
  handTimelineL: DEFAULT_HAND_TIMELINE_L,
  handTimelineR: DEFAULT_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 9,
    torsoClearance: true,
    legClearance: true,
    claps: [
      { start: 0.24, end: 0.5, peakStart: 0.3, peakEnd: 0.46, fade: 0.06, peakFade: 0.06 },
      { start: 2.28, end: 2.56, peakStart: 2.33, peakEnd: 2.5, fade: 0.06, peakFade: 0.06 },
    ],
    crossedArms: [{ start: 5.7, end: 6.78, frontSide: "Right", fadeIn: 0.06, fadeOut: 0.08 }],
    rightFrontOffset: (t) => (t >= 5.65 ? 0.015 : 0),
  },
  polish: defaultDancePolish,
  face: defaultDanceFace,
};

export default DEFAULT_DANCE;
