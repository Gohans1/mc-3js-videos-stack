import type * as THREE from "three";

import type { HandSide } from "../ik";

export const ALL_ACTING_BEAT_IDS = [
  "feet-on-desk-phone-call",
  "police-crossed-arms-head-shake",
  "woman-crying-to-angry-desk-slam",
] as const;

export type ActingBeatId = (typeof ALL_ACTING_BEAT_IDS)[number];
export type ActingBeatQuery = ActingBeatId | (string & {});
export type Side = HandSide;

export interface BoneLookup {
  readonly bonePrefix?: string;
}

export interface ActingBeatClipRef {
  readonly key: string;
  readonly id: string;
  readonly url: string;
  readonly inplace?: boolean;
  readonly description?: string;
}

export interface ActingBeatCameraHitSpec {
  readonly amount: number;
  readonly decay: number;
  readonly max: readonly [number, number, number];
}

export interface ActingBeatCameraPreset {
  readonly name: string;
  readonly fov: number;
  readonly offset: readonly [number, number, number];
  readonly targetOffset: readonly [number, number, number];
  readonly description?: string;
  readonly hits?: ActingBeatCameraHitSpec;
}

export interface ActingBeatLightSpec {
  readonly kind: "key" | "fill" | "rim" | "practical" | "window" | "ambient" | "hdri";
  readonly color?: string | number;
  readonly intensity?: number;
  readonly positionOffset?: readonly [number, number, number];
  readonly targetOffset?: readonly [number, number, number];
  readonly description?: string;
}

export interface ActingBeatLightingPreset {
  readonly name: string;
  readonly mood: string;
  readonly exposure?: number;
  readonly grade?: string;
  readonly description?: string;
  readonly lights?: readonly ActingBeatLightSpec[];
}

export interface ActingBeatMeta {
  readonly id: ActingBeatId;
  readonly title: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly category: string;
  readonly mood: string;
  readonly tags: readonly string[];
  readonly description: string;
  readonly defaultCast: string;
  readonly pairedSet?: string;
  readonly clips: readonly ActingBeatClipRef[];
  readonly cameraPresets: readonly ActingBeatCameraPreset[];
  readonly lightingPresets: readonly ActingBeatLightingPreset[];
  readonly snippet: string;
}

export interface ActingBeatFilter {
  readonly category?: string;
  readonly mood?: string;
  readonly tag?: string;
  readonly query?: string;
}

export interface ActingBeatHandle<TFrame, TOverride = undefined> {
  update(t: number, override?: TOverride): TFrame;
}

export type SwingLimbReach = (
  target: THREE.Vector3,
  pole: THREE.Vector3,
  weight?: number,
  aim?: THREE.Vector3,
) => void;

export interface HeadBasis {
  readonly up: THREE.Vector3;
  readonly fwd: THREE.Vector3;
  readonly forward: THREE.Vector3;
  readonly right: THREE.Vector3;
}

export type FingerRestMap = Map<THREE.Object3D, THREE.Quaternion>;

export interface BuriedFaceOptions extends BoneLookup {
  readonly lean?: number;
  readonly sob?: number;
  readonly bow?: number;
  readonly elbows?: number;
}

export type BuriedFaceUpdateOpts = Omit<BuriedFaceOptions, "bonePrefix">;

export type BuriedFaceHandle = (t: number, cover: number, opts?: BuriedFaceUpdateOpts) => void;

export interface ParabolicHopOptions {
  readonly baseSpeed?: number;
  readonly stepSpeed?: number;
  readonly mod?: number;
  readonly multiplier?: number;
  readonly gravityHalf?: number;
  readonly maxWindow?: number;
}

export interface SeatedUpperActOptions extends BoneLookup {
  readonly name?: string;
  readonly from?: number;
  readonly to?: number;
  readonly upperPattern?: RegExp;
  readonly fps?: number;
}

export interface ScaledActOptions extends BoneLookup {
  readonly name?: string;
  readonly from?: number;
  readonly to?: number;
  readonly rate?: number;
  readonly once?: boolean;
  readonly fps?: number;
}

export interface RetargetMotionOptions {
  readonly clipIndex?: number;
  readonly clipName?: string;
  readonly fps?: number;
}

export interface ListenWindow {
  readonly start: number;
  readonly end: number;
  readonly phaseOrigin?: number;
}

export interface ActingBeatFaceOptions {
  readonly safeMakeHuman?: boolean;
}
