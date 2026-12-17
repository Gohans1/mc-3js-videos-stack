import * as THREE from "three";

import { HAND_POSES } from "../hands";
import type {
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandTimeline,
} from "../types";
import { BOOGIE_DOWN_DATA } from "./boogie-down-data";

export const BOOGIE_DOWN_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Boogie Down",
  source: "fortnite_emotes_v2.mdl (@Emote_Boogie_Down)",
  author: "Kodua / Franc1sco",
  url: "https://github.com/Franc1sco/Fortnite-Emotes-Extended",
  license: "GPL-3.0",
} as const;

export const BOOGIE_DOWN_HAND_TIMELINE_L: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.25, HAND_POSES.LOOSE],
  [0.75, HAND_POSES.OPEN],
  [1.15, HAND_POSES.JAZZ],
  [1.55, HAND_POSES.LOOSE],
  [1.75, HAND_POSES.OPEN],
  [2.05, HAND_POSES.JAZZ],
  [2.25, HAND_POSES.LOOSE],
  [2.75, HAND_POSES.LOOSE],
  [3.32, HAND_POSES.FIST],
  [3.48, HAND_POSES.FIST],
  [3.58, HAND_POSES.OPEN],
  [3.74, HAND_POSES.LOOSE],
  [3.84, HAND_POSES.FIST],
  [4.02, HAND_POSES.FIST],
  [4.12, HAND_POSES.OPEN],
  [4.28, HAND_POSES.LOOSE],
  [4.4, HAND_POSES.LOOSE],
];

export const BOOGIE_DOWN_HAND_TIMELINE_R: HandTimeline = [
  [0.0, HAND_POSES.LOOSE],
  [0.15, HAND_POSES.OPEN],
  [0.55, HAND_POSES.JAZZ],
  [0.85, HAND_POSES.LOOSE],
  [1.2, HAND_POSES.JAZZ],
  [1.65, HAND_POSES.LOOSE],
  [2.25, HAND_POSES.LOOSE],
  [2.78, HAND_POSES.OPEN],
  [3.15, HAND_POSES.JAZZ],
  [3.32, HAND_POSES.FIST],
  [3.48, HAND_POSES.FIST],
  [3.58, HAND_POSES.OPEN],
  [3.74, HAND_POSES.LOOSE],
  [3.84, HAND_POSES.FIST],
  [4.02, HAND_POSES.FIST],
  [4.12, HAND_POSES.OPEN],
  [4.28, HAND_POSES.LOOSE],
  [4.4, HAND_POSES.LOOSE],
];

export function boogieDownFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = BOOGIE_DOWN_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;
  const pulse = (center: number, width: number) => {
    const d = Math.abs(u - center);
    return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2)) ** 2;
  };
  const groove = Math.sin(u * Math.PI * 8) ** 2;
  const leftReach = pulse(0.43, 0.08);
  const rightReach = pulse(0.69, 0.09);
  const jump1 = pulse(0.83, 0.06);
  const jump2 = pulse(0.95, 0.06);
  const jumps = Math.max(jump1, jump2);

  const smile = Math.min(
    0.9,
    0.5 + 0.14 * groove + 0.16 * leftReach + 0.2 * rightReach + 0.22 * jumps,
  );
  const cheek = smile * 0.55;
  const browUp = Math.min(
    0.8,
    0.12 + 0.14 * groove + 0.28 * leftReach + 0.34 * rightReach + 0.32 * jumps,
  );
  const smirk = 0.1 * leftReach + 0.08 * rightReach;

  return {
    mouthSmileLeft: THREE.MathUtils.clamp(smile - smirk * 0.25, 0, 1),
    mouthSmileRight: THREE.MathUtils.clamp(smile + smirk, 0, 1),
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: THREE.MathUtils.clamp(0.18 + 0.12 * jumps + 0.08 * rightReach, 0, 1),
    eyeSquintRight: THREE.MathUtils.clamp(0.18 + 0.12 * jumps + 0.08 * rightReach, 0, 1),
    jawOpen: THREE.MathUtils.clamp(0.06 + 0.08 * groove + 0.12 * rightReach + 0.18 * jumps, 0, 1),
    browInnerUp: browUp * 0.5,
    browOuterUpLeft: browUp * 0.65,
    browOuterUpRight: Math.min(0.85, browUp * 0.65 + 0.15 * rightReach),
  };
}

export const BOOGIE_DOWN_DANCE: FortniteDanceDefinition = {
  id: "boogie-down",
  name: "Boogie Down",
  clipName: "Fortnite_Boogie_Down",
  description:
    "Upbeat 108 BPM disco-funk shoulder bounce, hip groove, alternating sky reaches, and celebratory double-jump finale",
  loop: true,
  bpm: 108,
  credit: BOOGIE_DOWN_CREDIT,
  data: BOOGIE_DOWN_DATA,
  clavicleScale: 0.45,
  handTimelineL: BOOGIE_DOWN_HAND_TIMELINE_L,
  handTimelineR: BOOGIE_DOWN_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 10,
    headPitchMinDeg: 24,
    torsoClearance: true,
    thighClearance: true,
    minThighGap: 0.13,
    legClearance: true,
  },
  face: boogieDownFace,
};

export default BOOGIE_DOWN_DANCE;
