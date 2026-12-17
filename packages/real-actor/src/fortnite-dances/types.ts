import type * as THREE from "three";

import type { ActSpec, Cue, Place } from "../perform";

export const ALL_FORTNITE_DANCE_IDS = [
  "default",
  "floss",
  "take-the-l",
  "orange-justice",
  "get-griddy",
  "billy-bounce",
  "scenario",
  "electro-shuffle",
  "fresh",
  "best-mates",
  "boogie-down",
  "hype",
  "laugh-it-up",
  "renegade",
  "gangnam-style",
  "smooth-moves",
] as const;

export type FortniteDanceId = (typeof ALL_FORTNITE_DANCE_IDS)[number];
export type FortniteDanceQuery = FortniteDanceId | (string & {});
export type FortniteDanceTier = "S" | "A" | "B";

export interface FortniteDanceCredit {
  readonly title: string;
  readonly source: string;
  readonly author: string;
  readonly url: string;
  readonly license: string;
}

export interface FortniteDanceMeta {
  readonly id: FortniteDanceId;
  readonly title: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly tier: FortniteDanceTier;
  readonly mood: string;
  readonly tags: readonly string[];
  readonly signatureMoves: string;
  readonly clipName: string;
  readonly description: string;
  readonly duration: number;
  readonly fps: number;
  readonly frames: number;
  readonly loop: boolean;
  readonly bpm?: number;
  readonly credit: FortniteDanceCredit;
}

export interface FortniteDanceFilter {
  readonly tier?: FortniteDanceTier;
  readonly mood?: string;
  readonly tag?: string;
  readonly query?: string;
}

export interface FortniteDanceSequenceStep extends FortniteDanceActOptions {
  readonly dance: FortniteDanceQuery;
  readonly at?: Place;
  readonly yaw?: number;
  readonly duration?: number;
}

export interface FortniteDanceSequenceOptions {
  readonly startAt?: number;
  readonly at?: Place;
  readonly yaw?: number;
  readonly actPrefix?: string;
}

export interface FortniteDanceScheduleEntry {
  readonly index: number;
  readonly id: FortniteDanceId;
  readonly actKey: string;
  readonly start: number;
  readonly end: number;
}

export interface FortniteDanceSequenceResult {
  readonly acts: Record<string, ActSpec>;
  readonly cues: Cue[];
  readonly schedule: readonly FortniteDanceScheduleEntry[];
  readonly totalDuration: number;
  readonly face: (t: number) => Record<string, number>;
}

export interface PackedDanceData {
  readonly fps: number;
  readonly frames: number;
  readonly duration: number;
  readonly bones: readonly string[];
  readonly alignDirs: Readonly<Record<string, readonly [number, number, number]>>;
  readonly quatsB64: string;
  readonly hipsB64: string;
}

export const FINGER_NAMES = ["Index", "Middle", "Ring", "Pinky", "Thumb"] as const;
export type FingerName = (typeof FINGER_NAMES)[number];

export interface FingerRig {
  hand: THREE.Object3D;
  bones: Record<FingerName, (THREE.Object3D | null)[]>;
  restQuats: Record<FingerName, THREE.Quaternion[]>;
  curlAxes: Record<FingerName, THREE.Vector3[]>;
  palmNormalLocal: THREE.Vector3;
  fingerFwdLocal: THREE.Vector3;
}

export interface HandPose {
  readonly index: number;
  readonly middle: number;
  readonly ring: number;
  readonly pinky: number;
  readonly thumb: number;
  readonly wristRelax: number;
}

export type HandTimeline = readonly (readonly [number, HandPose])[];

export interface ClapWindow {
  readonly start: number;
  readonly end: number;
  readonly peakStart: number;
  readonly peakEnd: number;
  readonly fade?: number;
  readonly peakFade?: number;
}

export interface CrossedArmsWindow {
  readonly start: number;
  readonly end: number;
  readonly frontSide?: "Left" | "Right";
  readonly fadeIn?: number;
  readonly fadeOut?: number;
}

export interface FortniteDanceSolverConfig {
  readonly headPitchMaxDeg?: number | null;
  readonly headPitchMinDeg?: number | null;
  readonly torsoClearance?: boolean;
  readonly fullArmTorsoClearance?: boolean;
  readonly thighClearance?: boolean;
  readonly minThighGap?: number;
  readonly legClearance?: boolean;
  readonly minKneeGapScale?: number;
  readonly minShinGapScale?: number;
  readonly maxStepDeg?: number | null;
  readonly claps?: readonly ClapWindow[];
  readonly crossedArms?: readonly CrossedArmsWindow[];
  readonly leftFrontOffset?: (t: number) => number;
  readonly rightFrontOffset?: (t: number) => number;
  readonly useRawFingers?: boolean;
  readonly limbAlignBones?: readonly string[];
}

export interface ChoreographyPolishContext {
  readonly person: THREE.Object3D;
  readonly t: number;
  readonly frame: number;
  readonly duration: number;
  readonly restHeadFwd: THREE.Vector3;
  readonly restHeadQuat: THREE.Quaternion;
  readonly fingerRigL: FingerRig | null;
  readonly fingerRigR: FingerRig | null;
  readonly shoulderSpan: number;
  readonly hipSpan: number;
}

export interface AntiClipContext {
  readonly person: THREE.Object3D;
  readonly t: number;
  readonly frame: number;
  readonly chestFwdR: number;
  readonly waistFwdR: number;
  readonly torsoSideR: number;
  readonly shoulderSpan: number;
  readonly hipSpan: number;
  readonly fingerRigL: FingerRig | null;
  readonly fingerRigR: FingerRig | null;
  readonly isPopReverify: boolean;
}

export interface FortniteDanceDefinition {
  readonly id: FortniteDanceId;
  readonly title?: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly tier?: FortniteDanceTier;
  readonly mood?: string;
  readonly tags?: readonly string[];
  readonly signatureMoves?: string;
  readonly clipName: string;
  readonly description: string;
  readonly loop: boolean;
  readonly bpm?: number;
  readonly credit: FortniteDanceCredit;
  readonly data: PackedDanceData;
  readonly clavicleScale?: number;
  readonly handTimelineL?: HandTimeline;
  readonly handTimelineR?: HandTimeline;
  readonly solvers?: FortniteDanceSolverConfig;
  readonly polish?: (ctx: ChoreographyPolishContext) => void;
  readonly antiClip?: (ctx: AntiClipContext) => void;
  readonly face?: (t: number) => Record<string, number>;
}

export interface FortniteDanceOptions {
  name?: string;
  ground?: boolean;
  antiClip?: boolean;
  clavicleScale?: number;
}

export interface FortniteDanceActOptions extends FortniteDanceOptions {
  once?: boolean;
  from?: number;
  to?: number;
  rate?: number;
}

export type FortniteDanceActSpec = ActSpec;
