import * as THREE from "three";

import { clampMakeHumanMouth, type FaceWeights } from "../expressions";
import { setFace } from "../face";
import { bendBone, palmTo, poseHandFingers, type HandFingersControl } from "../ik";
import { type ActSpec, type Cue, motionLibrary, type Place } from "../perform";
import type { MotionLibrary } from "../person";
import {
  buildScaledAct,
  captureFingerRest,
  findBone,
  ramp,
  relaxFingers,
  resolveBone,
  retargetMotion,
  swingArmReach,
  swingLimbReach,
} from "./shared";
import type {
  ActingBeatCameraPreset,
  ActingBeatClipRef,
  ActingBeatHandle,
  ActingBeatLightingPreset,
  ActingBeatMeta,
  BoneLookup,
  Side,
} from "./types";

export interface CrossedArmsOffsets {
  readonly across: number;
  readonly lowerFwd: number;
  readonly upperFwd: number;
  readonly lowerDown: number;
  readonly upperDown: number;
  readonly elbowOut: number;
  readonly elbowFwd: number;
  readonly elbowDown: number;
}

export interface ProceduralHeadShakeOptions {
  readonly start: number;
  readonly end?: number;
  readonly freqHz?: number;
  readonly ampRad?: number;
}

export interface CrossedArmsHeadShakeFrameState {
  fold: number;
  sinceImpact: number | null;
  startleAngleRad: number;
  headShakeAngleRad: number;
}

export interface CrossedArmsHeadShakeFrame extends CrossedArmsHeadShakeFrameState {
  faceWeights: FaceWeights | null;
}

export interface CrossedArmsHeadShakeOverride {
  readonly sinceImpact?: number;
  readonly fold?: number;
}

export type CrossedArmsHandPose = "clip" | "tuck";

export interface CrossedArmsHeadShakeOptions extends BoneLookup {
  readonly foldStart?: number;
  readonly foldDuration?: number;
  readonly topArm?: Side;
  readonly handPose?: CrossedArmsHandPose;
  readonly armOffsets?: Partial<CrossedArmsOffsets>;
  readonly impactTimes?: readonly number[];
  readonly startleAmp?: number;
  readonly startleDecay?: number;
  readonly proceduralHeadShake?: ProceduralHeadShakeOptions;
  readonly face?:
    | false
    | FaceWeights
    | ((t: number, frame: CrossedArmsHeadShakeFrameState) => FaceWeights);
  readonly safeMakeHuman?: boolean;
}

export interface PoliceCrossedArmsActsOptions extends BoneLookup {
  readonly rate?: number;
  readonly from?: number;
  readonly to?: number;
  readonly once?: boolean;
  readonly idleOnce?: boolean;
  readonly fps?: number;
  readonly clipIndex?: number;
  readonly clipName?: string;
}

export interface PoliceCrossedArmsCueSpec {
  readonly at: Place;
  readonly shakeAt: number;
  readonly from?: number;
  readonly yaw?: number;
  readonly fade?: number;
  readonly idleAct?: string;
  readonly refuseAct?: string;
  readonly hideBefore?: boolean;
}

export interface PoliceCrossedArmsClipInput {
  readonly idle: MotionLibrary | THREE.AnimationClip;
  readonly shakeNo: MotionLibrary | THREE.AnimationClip;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const DEFAULT_HEAD_SHAKE_FREQ_HZ = 2.2;
const DEFAULT_HEAD_SHAKE_AMP_RAD = 0.28;
const HEAD_SHAKE_FADE_SEC = 0.08;
const STARTLE_RISE_START = 0.03;
const STARTLE_RISE_END = 0.12;

const DEFAULT_ARM_OFFSETS: CrossedArmsOffsets = {
  across: 0.09,
  lowerFwd: 0.17,
  upperFwd: 0.2,
  lowerDown: 0.12,
  upperDown: 0.08,
  elbowOut: 0.5,
  elbowFwd: 0.1,
  elbowDown: 0.3,
};

export const POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS = {
  idle: {
    key: "idle",
    id: "mixamo:c9c6d0d5-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Breathing_Idle_c9c6d0d5.fbx",
    description: "Standing breathing idle while arms fold across chest",
  },
  shakeNo: {
    key: "shakeNo",
    id: "mixamo:c9c90fbc-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Shaking_Head_No_Annoyed_c9c90fbc.fbx",
    inplace: true,
    description: "Annoyed head-shake refusal clip (scaled 2.2x by default)",
  },
} as const satisfies Record<"idle" | "shakeNo", ActingBeatClipRef>;

export const POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS = {
  cast: "Police_Male_03",
  yaw: Math.PI / 2,
  rate: 2.2,
  foldDuration: 0.4,
  counterDistance: 0.42,
  counterHeight: 1.0,
  startleAmp: 0.16,
  startleDecay: 4,
  armOffsets: DEFAULT_ARM_OFFSETS,
  camera: {
    name: "over-left-shoulder",
    fov: 50,
    offset: [0.7, 1.75, -1.18] as const,
    targetOffset: [-0.4, 1.3, 1.5] as const,
    description:
      "Actor-local (+x left, +y up, +z fwd) over officer left shoulder framing counter refusal (japan-vanish sob shot)",
  } satisfies ActingBeatCameraPreset,
  lighting: {
    name: "station-day",
    mood: "cool fluorescent police lobby with daylight spill",
    exposure: 1.5,
    description:
      "Actor-local (+x left, +y up, +z fwd) police station counter daytime lighting preset matching japan-vanish station-day",
    lights: [
      {
        kind: "hdri",
        intensity: 1.1,
        description: "Daytime sky HDRI environment spill",
      },
      {
        kind: "key",
        color: "#fff0d8",
        intensity: 5,
        description: "Daylight sun key (azimuth 70 deg, elevation 38 deg)",
      },
      {
        kind: "practical",
        color: "#f2f5ff",
        intensity: 32,
        positionOffset: [0, 2.85, -0.08] as const,
        targetOffset: [0, 0, -0.08] as const,
        description: "Overhead counter spot (lobby-counter-cast, 75 deg, penumbra 0.9)",
      },
      {
        kind: "practical",
        color: "#eef3ff",
        intensity: 3,
        positionOffset: [0.2, 2.93, -0.08] as const,
        targetOffset: [0.2, 0, -0.08] as const,
        description: "Lobby ceiling panel north (lobby-bank-north)",
      },
      {
        kind: "practical",
        color: "#eef3ff",
        intensity: 3,
        positionOffset: [-3.4, 2.93, -0.08] as const,
        targetOffset: [-3.4, 0, -0.08] as const,
        description: "Lobby ceiling panel south (lobby-bank-south)",
      },
      {
        kind: "fill",
        color: "#eceef2",
        intensity: 0.55,
        positionOffset: [-1.6, 0.03, 0.22] as const,
        targetOffset: [-1.6, 2.95, 0.22] as const,
        description: "Pale floor bounce onto ceiling (lobby-bounce)",
      },
    ],
  } satisfies ActingBeatLightingPreset,
} as const;

export const POLICE_CROSSED_ARMS_HEAD_SHAKE_META: ActingBeatMeta = {
  id: "police-crossed-arms-head-shake",
  title: "Police Crossed Arms & Head Shake",
  name: "police-crossed-arms-head-shake",
  aliases: [
    "crossed arms",
    "arms folded",
    "head shake",
    "officer refusal",
    "police counter",
    "shake no",
  ],
  category: "confrontation",
  mood: "stern, dismissive, bureaucratic",
  tags: ["police", "counter", "crossed-arms", "head-shake", "refusal", "startle", "station"],
  description:
    "Counter officer folds arms tightly across chest with staggered forearm clearance (default handPose 'clip' for over-shoulder parity, or 'tuck' for front/3-4 shots), shakes head firmly in refusal (2.2x), and jolts back on desk slams.",
  defaultCast: POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.cast,
  pairedSet: "film-props/sets/police-station",
  clips: [
    POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.idle,
    POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.shakeNo,
  ],
  cameraPresets: [POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.camera],
  lightingPresets: [POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.lighting],
  snippet: `const acts = await policeCrossedArmsActs(officer);
const cues = policeCrossedArmsCues({ at: [x, y, z], shakeAt: 2.32, yaw: Math.PI / 2 });
const run = perform(officer, acts, cues);
const beat = createCrossedArmsHeadShake(officer, { foldStart: 0.05, handPose: "tuck", impactTimes: [4.65, 5.01] });
run.at(t);
beat.update(t);`,
};

export async function policeCrossedArmsActs(
  person: THREE.Object3D,
  urls?: Partial<Record<"idle" | "shakeNo", string>>,
  opts?: PoliceCrossedArmsActsOptions,
): Promise<Record<"idle" | "refuse", ActSpec>> {
  const [idle, shakeNo] = await Promise.all([
    motionLibrary(urls?.idle ?? POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.idle.url),
    motionLibrary(urls?.shakeNo ?? POLICE_CROSSED_ARMS_HEAD_SHAKE_CLIPS.shakeNo.url),
  ]);
  return policeCrossedArmsActsFrom(person, { idle, shakeNo }, opts);
}

export function policeCrossedArmsActsFrom(
  person: THREE.Object3D,
  clips: PoliceCrossedArmsClipInput,
  opts?: PoliceCrossedArmsActsOptions,
): Record<"idle" | "refuse", ActSpec> {
  const retargetOpts = {
    fps: opts?.fps,
    clipIndex: opts?.clipIndex,
    clipName: opts?.clipName,
  };
  const idleClip = retargetMotion(person, clips.idle, retargetOpts);
  const shakeClip = retargetMotion(person, clips.shakeNo, retargetOpts);
  const refuse = buildScaledAct(shakeClip, {
    name: "refuse",
    from: opts?.from ?? 0,
    to: opts?.to,
    rate: opts?.rate ?? POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.rate,
    once: opts?.once ?? false,
    fps: opts?.fps,
    bonePrefix: opts?.bonePrefix,
  });
  return {
    idle: { motion: idleClip, once: opts?.idleOnce ?? false },
    refuse,
  };
}

export function policeCrossedArmsCues(spec: PoliceCrossedArmsCueSpec): Cue[] {
  const from = spec.from ?? 0;
  if (!Number.isFinite(from) || !Number.isFinite(spec.shakeAt) || spec.shakeAt < from) {
    throw new RangeError(
      `policeCrossedArmsCues requires finite shakeAt (${spec.shakeAt}) >= from (${from})`,
    );
  }
  const idleAct = spec.idleAct ?? "idle";
  const refuseAct = spec.refuseAct ?? "refuse";
  const yawPart = spec.yaw === undefined ? {} : { yaw: spec.yaw };
  const fadePart = spec.fade === undefined ? {} : { fade: spec.fade };
  const cues: Cue[] = [];
  if (spec.hideBefore && from > 0) {
    cues.push({ t: 0, at: spec.at, act: idleAct, ...yawPart, hide: true });
  }
  if (spec.shakeAt > from) {
    cues.push({ t: from, at: spec.at, act: idleAct, ...yawPart });
  }
  cues.push({ t: spec.shakeAt, at: spec.at, act: refuseAct, ...yawPart, ...fadePart });
  return cues;
}

function hasPalmBones(person: THREE.Object3D, side: Side, prefix: string | undefined): boolean {
  return (
    Boolean(findBone(person, `${side}Hand`, prefix)) &&
    Boolean(findBone(person, `${side}HandMiddle1`, prefix)) &&
    Boolean(findBone(person, `${side}HandIndex1`, prefix)) &&
    Boolean(findBone(person, `${side}HandPinky1`, prefix))
  );
}

function resolveSidePrefix(
  person: THREE.Object3D,
  side: Side,
  prefix: string | undefined,
): string | undefined {
  const handBone = findBone(person, `${side}Hand`, prefix);
  if (!handBone) return prefix;
  const suffix = `${side}Hand`;
  return handBone.name.endsWith(suffix)
    ? handBone.name.slice(0, handBone.name.length - suffix.length)
    : prefix;
}

function createPalmTo(
  person: THREE.Object3D,
  side: Side,
  prefix: string | undefined,
): ((dir: THREE.Vector3, weight?: number) => void) | null {
  if (!hasPalmBones(person, side, prefix)) return null;
  return palmTo(person, side, { bonePrefix: prefix });
}

function createHandFingers(
  person: THREE.Object3D,
  side: Side,
  prefix: string | undefined,
): HandFingersControl | null {
  if (!hasPalmBones(person, side, prefix)) return null;
  return poseHandFingers(person, side, { bonePrefix: prefix });
}

function resolveSinceImpact(
  t: number,
  impactTimes: readonly number[] | undefined,
  overrideSinceImpact: number | undefined,
): number | null {
  if (overrideSinceImpact !== undefined) {
    return Number.isFinite(overrideSinceImpact) && overrideSinceImpact >= 0
      ? overrideSinceImpact
      : null;
  }
  if (!impactTimes || impactTimes.length === 0) return null;
  let latest = -Infinity;
  for (let i = 0; i < impactTimes.length; i++) {
    const impactT = impactTimes[i]!;
    if (Number.isFinite(impactT) && impactT <= t && impactT > latest) {
      latest = impactT;
    }
  }
  return latest > -Infinity ? t - latest : null;
}

function computeProceduralHeadShake(
  t: number,
  cfg: ProceduralHeadShakeOptions | undefined,
): number {
  if (!cfg || !Number.isFinite(t)) return 0;
  const { start, end } = cfg;
  if (!Number.isFinite(start) || t < start) return 0;
  if (end !== undefined && (!Number.isFinite(end) || end <= start || t > end)) return 0;
  const freqHz = cfg.freqHz ?? DEFAULT_HEAD_SHAKE_FREQ_HZ;
  const ampRad = cfg.ampRad ?? DEFAULT_HEAD_SHAKE_AMP_RAD;
  if (!Number.isFinite(freqHz) || !Number.isFinite(ampRad) || freqHz <= 0 || ampRad === 0) {
    return 0;
  }
  const fadeIn = ramp(t, start, start + HEAD_SHAKE_FADE_SEC);
  const fadeOut =
    end !== undefined ? 1 - ramp(t, Math.max(start, end - HEAD_SHAKE_FADE_SEC), end) : 1;
  const angle = ampRad * fadeIn * fadeOut * Math.sin(2 * Math.PI * freqHz * (t - start));
  return angle === 0 ? 0 : angle;
}

export function createCrossedArmsHeadShake(
  person: THREE.Object3D,
  opts?: CrossedArmsHeadShakeOptions,
): ActingBeatHandle<CrossedArmsHeadShakeFrame, CrossedArmsHeadShakeOverride> {
  const bonePrefix = opts?.bonePrefix;
  const foldStart = opts?.foldStart ?? 0;
  const foldDuration = opts?.foldDuration ?? POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.foldDuration;
  const topArm: Side = opts?.topArm ?? "Right";
  const handPose: CrossedArmsHandPose = opts?.handPose ?? "clip";
  const isTuck = handPose === "tuck";
  const tuckFwdBoost = isTuck ? 0.02 : 0;
  const tuckTopFwdBoost = isTuck ? 0.03 : 0;
  const offsets: CrossedArmsOffsets = {
    across: opts?.armOffsets?.across ?? DEFAULT_ARM_OFFSETS.across,
    lowerFwd: opts?.armOffsets?.lowerFwd ?? DEFAULT_ARM_OFFSETS.lowerFwd + tuckFwdBoost,
    upperFwd: opts?.armOffsets?.upperFwd ?? DEFAULT_ARM_OFFSETS.upperFwd + tuckTopFwdBoost,
    lowerDown: opts?.armOffsets?.lowerDown ?? DEFAULT_ARM_OFFSETS.lowerDown,
    upperDown: opts?.armOffsets?.upperDown ?? DEFAULT_ARM_OFFSETS.upperDown,
    elbowOut: opts?.armOffsets?.elbowOut ?? DEFAULT_ARM_OFFSETS.elbowOut,
    elbowFwd: opts?.armOffsets?.elbowFwd ?? DEFAULT_ARM_OFFSETS.elbowFwd,
    elbowDown: opts?.armOffsets?.elbowDown ?? DEFAULT_ARM_OFFSETS.elbowDown,
  };
  const impactTimes = opts?.impactTimes;
  const startleAmp = opts?.startleAmp ?? POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.startleAmp;
  const startleDecay = opts?.startleDecay ?? POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.startleDecay;
  const proceduralHeadShake = opts?.proceduralHeadShake;
  const faceOpt = opts?.face ?? false;
  const safeMakeHuman = opts?.safeMakeHuman ?? false;

  const leftPrefix = isTuck ? resolveSidePrefix(person, "Left", bonePrefix) : bonePrefix;
  const rightPrefix = isTuck ? resolveSidePrefix(person, "Right", bonePrefix) : bonePrefix;
  const tuckPrefix = leftPrefix ?? rightPrefix ?? bonePrefix;

  const leftReach =
    isTuck && hasPalmBones(person, "Left", leftPrefix)
      ? swingLimbReach(person, "LeftArm", "LeftForeArm", "LeftHand", "LeftHandMiddle1", {
          bonePrefix: leftPrefix,
        })
      : swingArmReach(person, "Left", { bonePrefix });
  const rightReach =
    isTuck && hasPalmBones(person, "Right", rightPrefix)
      ? swingLimbReach(person, "RightArm", "RightForeArm", "RightHand", "RightHandMiddle1", {
          bonePrefix: rightPrefix,
        })
      : swingArmReach(person, "Right", { bonePrefix });
  const spine1Bone = resolveBone(person, "Spine1", bonePrefix);
  const spine2Bone = resolveBone(person, "Spine2", bonePrefix);
  const spine1Bend = bendBone(person, spine1Bone.name, { bonePrefix: "" });
  const headBone = proceduralHeadShake ? resolveBone(person, "Head", bonePrefix) : null;
  const headBend = headBone ? bendBone(person, headBone.name, { bonePrefix: "" }) : null;
  const leftPalm = isTuck ? createPalmTo(person, "Left", leftPrefix) : null;
  const rightPalm = isTuck ? createPalmTo(person, "Right", rightPrefix) : null;
  const leftFingers = isTuck ? createHandFingers(person, "Left", leftPrefix) : null;
  const rightFingers = isTuck ? createHandFingers(person, "Right", rightPrefix) : null;
  const fingerRest = isTuck ? captureFingerRest(person, tuckPrefix) : undefined;

  const rootQuat = new THREE.Quaternion();
  const left = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const upAxis = new THREE.Vector3();
  const chest = new THREE.Vector3();
  const crossed = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const palmDir = new THREE.Vector3();

  const stateSnapshot: CrossedArmsHeadShakeFrameState = {
    fold: 0,
    sinceImpact: null,
    startleAngleRad: 0,
    headShakeAngleRad: 0,
  };

  const frame: CrossedArmsHeadShakeFrame = {
    fold: 0,
    sinceImpact: null,
    startleAngleRad: 0,
    headShakeAngleRad: 0,
    faceWeights: null,
  };

  const leftIsTop = topArm === "Left";
  const leftFwd = leftIsTop ? offsets.upperFwd : offsets.lowerFwd;
  const leftDown = leftIsTop ? offsets.upperDown : offsets.lowerDown;
  const rightFwd = leftIsTop ? offsets.lowerFwd : offsets.upperFwd;
  const rightDown = leftIsTop ? offsets.lowerDown : offsets.upperDown;

  return {
    update(t: number, override?: CrossedArmsHeadShakeOverride): CrossedArmsHeadShakeFrame {
      const rawFold =
        override?.fold !== undefined
          ? THREE.MathUtils.clamp(override.fold, 0, 1)
          : foldDuration <= 0
            ? t >= foldStart
              ? 1
              : 0
            : ramp(t, foldStart, foldStart + foldDuration);
      const fold = Number.isFinite(rawFold) ? rawFold : 0;

      const sinceImpact = resolveSinceImpact(t, impactTimes, override?.sinceImpact);
      const visible = person.visible;
      const rawStartle =
        visible && sinceImpact !== null
          ? -startleAmp *
            ramp(sinceImpact, STARTLE_RISE_START, STARTLE_RISE_END) *
            Math.exp(-startleDecay * sinceImpact)
          : 0;
      const startleAngleRad = rawStartle === 0 ? 0 : rawStartle;
      const headShakeAngleRad = visible ? computeProceduralHeadShake(t, proceduralHeadShake) : 0;

      if (visible && (startleAngleRad !== 0 || fold > 0 || (headBend && headShakeAngleRad !== 0))) {
        person.updateMatrixWorld(true);
        person.getWorldQuaternion(rootQuat);
        if (startleAngleRad !== 0) {
          left.set(1, 0, 0).applyQuaternion(rootQuat);
          spine1Bend(left, startleAngleRad);
        }

        if (fold > 0) {
          if (startleAngleRad === 0) {
            left.set(1, 0, 0).applyQuaternion(rootQuat);
          }
          person.updateMatrixWorld(true);
          spine2Bone.getWorldPosition(chest);
          fwd.set(0, 0, 1).applyQuaternion(rootQuat);

          crossed
            .copy(chest)
            .addScaledVector(left, -offsets.across)
            .addScaledVector(fwd, leftFwd);
          crossed.y -= leftDown;
          pole
            .copy(chest)
            .addScaledVector(left, offsets.elbowOut)
            .addScaledVector(fwd, offsets.elbowFwd);
          pole.y -= offsets.elbowDown;
          if (isTuck) {
            aim
              .copy(crossed)
              .addScaledVector(left, -(leftIsTop ? 0.08 : 0.06))
              .addScaledVector(fwd, -(leftIsTop ? 0.02 : 0.04));
            aim.y -= leftIsTop ? 0.02 : 0.04;
            leftReach(crossed, pole, fold, aim);
            palmDir.set(0, -0.64, 0).addScaledVector(left, 0.45).addScaledVector(fwd, -0.62).normalize();
            leftPalm?.(palmDir, fold);
          } else {
            leftReach(crossed, pole, fold);
          }

          crossed
            .copy(chest)
            .addScaledVector(left, offsets.across)
            .addScaledVector(fwd, rightFwd);
          crossed.y -= rightDown;
          pole
            .copy(chest)
            .addScaledVector(left, -offsets.elbowOut)
            .addScaledVector(fwd, offsets.elbowFwd);
          pole.y -= offsets.elbowDown;
          if (isTuck) {
            aim
              .copy(crossed)
              .addScaledVector(left, leftIsTop ? 0.06 : 0.08)
              .addScaledVector(fwd, -(leftIsTop ? 0.04 : 0.02));
            aim.y -= leftIsTop ? 0.04 : 0.02;
            rightReach(crossed, pole, fold, aim);
            palmDir.set(0, -0.64, 0).addScaledVector(left, -0.45).addScaledVector(fwd, -0.62).normalize();
            rightPalm?.(palmDir, fold);
          } else {
            rightReach(crossed, pole, fold);
          }

          if (isTuck) {
            relaxFingers(person, fold, fingerRest, tuckPrefix);
            leftFingers?.curl(0.35 * fold, 0);
            rightFingers?.curl(0.35 * fold, 0);
          }
        }

        if (headBend && headShakeAngleRad !== 0) {
          upAxis.copy(WORLD_UP).applyQuaternion(rootQuat);
          headBend(upAxis, headShakeAngleRad);
        }
      }

      let faceWeights: FaceWeights | null = null;
      if (faceOpt && visible) {
        stateSnapshot.fold = fold;
        stateSnapshot.sinceImpact = sinceImpact;
        stateSnapshot.startleAngleRad = startleAngleRad;
        stateSnapshot.headShakeAngleRad = headShakeAngleRad;
        const rawFace = typeof faceOpt === "function" ? faceOpt(t, stateSnapshot) : faceOpt;
        faceWeights = safeMakeHuman ? clampMakeHumanMouth(rawFace) : rawFace;
        setFace(person, faceWeights);
      }

      frame.fold = fold;
      frame.sinceImpact = sinceImpact;
      frame.startleAngleRad = startleAngleRad;
      frame.headShakeAngleRad = headShakeAngleRad;
      frame.faceWeights = faceWeights;
      return frame;
    },
  };
}
