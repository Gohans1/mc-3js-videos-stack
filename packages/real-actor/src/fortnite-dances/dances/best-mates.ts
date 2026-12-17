import * as THREE from "three";

import { HAND_POSES } from "../hands";
import type {
  FortniteDanceCredit,
  FortniteDanceDefinition,
  HandPose,
  HandTimeline,
} from "../types";
import { BEST_MATES_DATA } from "./best-mates-data";

export const BEST_MATES_CREDIT: FortniteDanceCredit = {
  title: "Fortnite Best Mates",
  source: "Fortnite Emotes Extended (fnemotes_nearlycivilized_v2.mdl @Emote_BandOfTheFort)",
  author: "Ferks-FK / Kodua",
  url: "https://github.com/Ferks-FK/Fortnite-Emotes-Extended/blob/master/models/player/kodua/fnemotes_nearlycivilized_v2.mdl",
  license: "GPL-3.0",
} as const;

const SWING_FIST: HandPose = {
  index: 0.78,
  middle: 0.84,
  ring: 0.88,
  pinky: 0.9,
  thumb: 0.58,
  wristRelax: 0.52,
};

const EXTEND_TUCK: HandPose = {
  ...HAND_POSES.TUCK,
  wristRelax: 0.45,
};

export const BEST_MATES_HAND_TIMELINE_L: HandTimeline = [
  [0.0, SWING_FIST],
  [0.09, HAND_POSES.LOOSE],
  [0.23, EXTEND_TUCK],
  [0.37, HAND_POSES.LOOSE],
  [0.53, SWING_FIST],
  [0.65, HAND_POSES.LOOSE],
  [0.79, EXTEND_TUCK],
  [0.93, HAND_POSES.LOOSE],
  [1.07, SWING_FIST],
  [1.21, HAND_POSES.LOOSE],
  [1.36, EXTEND_TUCK],
  [1.5, HAND_POSES.LOOSE],
  [1.64, SWING_FIST],
  [1.79, HAND_POSES.LOOSE],
  [1.94, EXTEND_TUCK],
  [2.07, HAND_POSES.LOOSE],
  [2.2, SWING_FIST],
];

export const BEST_MATES_HAND_TIMELINE_R: HandTimeline = [
  [0.0, EXTEND_TUCK],
  [0.09, HAND_POSES.LOOSE],
  [0.23, SWING_FIST],
  [0.37, HAND_POSES.LOOSE],
  [0.53, EXTEND_TUCK],
  [0.65, HAND_POSES.LOOSE],
  [0.79, SWING_FIST],
  [0.93, HAND_POSES.LOOSE],
  [1.07, EXTEND_TUCK],
  [1.21, HAND_POSES.LOOSE],
  [1.36, SWING_FIST],
  [1.5, HAND_POSES.LOOSE],
  [1.64, EXTEND_TUCK],
  [1.79, HAND_POSES.LOOSE],
  [1.94, SWING_FIST],
  [2.07, HAND_POSES.LOOSE],
  [2.2, EXTEND_TUCK],
];

export function bestMatesFace(t: number): Record<string, number> {
  const safeT = Number.isFinite(t) ? t : 0;
  const dur = BEST_MATES_DATA.duration;
  const u = (((safeT % dur) + dur) % dur) / dur;

  const beat = 0.5 + 0.5 * Math.cos(u * Math.PI * 2 * 8);
  const stride = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 4);
  const smile = THREE.MathUtils.clamp(0.74 + 0.2 * beat, 0, 0.96);
  const cheek = smile * 0.7;
  const brow = THREE.MathUtils.clamp(0.24 + 0.3 * beat, 0, 0.68);
  const grinLift = THREE.MathUtils.clamp(0.18 + 0.16 * beat, 0, 0.38);

  return {
    mouthSmileLeft: THREE.MathUtils.clamp(smile + 0.04 * stride, 0, 0.98),
    mouthSmileRight: THREE.MathUtils.clamp(smile + 0.04 * (1 - stride), 0, 0.98),
    mouthUpperUpLeft: grinLift,
    mouthUpperUpRight: grinLift,
    mouthLowerDownLeft: grinLift * 0.85,
    mouthLowerDownRight: grinLift * 0.85,
    cheekSquintLeft: cheek,
    cheekSquintRight: cheek,
    eyeSquintLeft: THREE.MathUtils.clamp(0.24 + 0.14 * beat, 0, 0.52),
    eyeSquintRight: THREE.MathUtils.clamp(0.24 + 0.14 * beat, 0, 0.52),
    jawOpen: THREE.MathUtils.clamp(0.2 + 0.22 * beat, 0, 0.45),
    browInnerUp: brow * 0.55,
    browOuterUpLeft: brow,
    browOuterUpRight: brow,
  };
}

export const BEST_MATES_DANCE: FortniteDanceDefinition = {
  id: "best-mates",
  name: "Best Mates",
  clipName: "Fortnite_Best_Mates",
  description:
    "Playful 108 BPM high-knee marching hop with raised arms swinging wide side-to-side and an ecstatic grin",
  loop: true,
  bpm: 108,
  credit: BEST_MATES_CREDIT,
  data: BEST_MATES_DATA,
  clavicleScale: 0.45,
  handTimelineL: BEST_MATES_HAND_TIMELINE_L,
  handTimelineR: BEST_MATES_HAND_TIMELINE_R,
  solvers: {
    headPitchMaxDeg: 10,
    headPitchMinDeg: 22,
    torsoClearance: true,
    thighClearance: true,
    minThighGap: 0.13,
    legClearance: true,
  },
  face: bestMatesFace,
};

export default BEST_MATES_DANCE;
