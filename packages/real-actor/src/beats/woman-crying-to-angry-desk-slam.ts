import * as THREE from "three";

import { clampMakeHumanMouth, type FaceWeights } from "../expressions";
import { setFace } from "../face";
import { bendBone, openHand, palmTo } from "../ik";
import { type ActSpec, type Cue, motionLibrary, type Place } from "../perform";
import { getLazyMorphRecord, type MotionLibrary } from "../person";
import { buriedFace, findBone, ramp, resolveBone, swingArmReach } from "./shared";
import type {
  ActingBeatCameraPreset,
  ActingBeatClipRef,
  ActingBeatFaceOptions,
  ActingBeatHandle,
  ActingBeatLightingPreset,
  ActingBeatMeta,
  BoneLookup,
  BuriedFaceUpdateOpts,
  Side,
  SwingLimbReach,
} from "./types";

const DEFAULT_PREFIX = "mixamorig";
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const WORLD_LEFT = new THREE.Vector3(1, 0, 0);
const EPS_SQ = 1e-12;
const FINGER_PATTERN = "Thumb|Index|Middle|Ring|Pinky";
const SLAM_SIDES: readonly (readonly [Side, 1 | -1])[] = [
  ["Left", 1],
  ["Right", -1],
];

export const WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS = {
  argue: {
    key: "argue",
    id: "mixamo:c9cd7919-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Standing_Arguing_With_Another_Person_c9cd7919.fbx",
    description: "Standing argument gestures for initial pleading and rage desk slams",
  },
  sad: {
    key: "sad",
    id: "mixamo:c9cccdb4-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Sad_Idle_Variation_1_c9cccdb4.fbx",
    description: "Sad idle base clip beneath buried-face sobbing",
  },
} as const satisfies Record<"argue" | "sad", ActingBeatClipRef>;

const CAMERA_PRESET: ActingBeatCameraPreset = {
  name: "koban-over-shoulder",
  fov: 50,
  offset: [-0.7, 1.75, 2.82],
  targetOffset: [0.4, 1.3, 0.14],
  description: "Over counter officer's left shoulder framing the visitor across the counter",
  hits: {
    amount: 1,
    decay: 3.2,
    max: [2.2, 2.4, 1.6],
  },
};

const LIGHTING_PRESET: ActingBeatLightingPreset = {
  name: "station-day",
  mood: "clinical-daylight",
  exposure: 1.5,
  description: "Daytime police station lobby fluorescents over the counter with sunlight spill",
  lights: [
    { kind: "hdri", intensity: 1.1 },
    { kind: "key", color: "#fff0d8", intensity: 5 },
    {
      kind: "practical",
      color: "#f2f5ff",
      intensity: 32,
      positionOffset: [0, 2.85, 1.72],
      targetOffset: [0, 0, 1.72],
      description: "Overhead counter spotlight casting lobby shadows",
    },
    { kind: "fill", color: "#eef3ff", intensity: 3 },
    {
      kind: "fill",
      color: "#eceef2",
      intensity: 0.55,
      description: "Upward pale-floor bounce area light (keep world.ambientIntensity at 0)",
    },
  ],
};

export const WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS = {
  cast: "Female_Adult_14",
  defaultYaw: -Math.PI / 2,
  counterHeight: 1.0,
  counterDistance: 0.42,
  slamReachAhead: 0.62,
  slamPalmOffsetY: 0.035,
  slamHalfSpan: 0.17,
  slamCount: 3,
  slamCadence: 0.36,
  firstSlamWindup: 0.34,
  slamWindup: 0.28,
  slamDownLead: 0.12,
  slamImpactWindow: 0.1,
  camera: CAMERA_PRESET,
  lighting: LIGHTING_PRESET,
} as const;

export const WOMAN_CRYING_TO_ANGRY_DESK_SLAM_META: ActingBeatMeta = {
  id: "woman-crying-to-angry-desk-slam",
  title: "Woman Crying to Angry Desk Slam",
  name: "Woman Crying to Angry Desk Slam",
  aliases: [
    "crying-to-desk-slam",
    "buried-face-desk-slam",
    "desk-slam",
    "angry-desk-slam",
    "wife-koban-slam",
  ],
  category: "confrontation",
  mood: "grief-to-rage",
  tags: [
    "crying",
    "sobbing",
    "buried-face",
    "rage",
    "desk-slam",
    "counter",
    "pleading",
    "arkit",
    "ik",
  ],
  description:
    "Three-phase counter confrontation: pleading while talking, breaking down sobbing with both hands buried over the bowed face, and snapping into rage to slam both open palms onto the counter three times.",
  defaultCast: WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.cast,
  pairedSet: "film-props/sets/police-station",
  clips: [WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS.argue, WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS.sad],
  cameraPresets: [CAMERA_PRESET],
  lightingPresets: [LIGHTING_PRESET],
  snippet: `const acts = await cryingToAngryDeskSlamActs();
const cues = cryingToAngryDeskSlamCues({ at: [1.2, 0], yaw: -Math.PI / 2, pleadAt: 0, cryAt: 2.5, rageAt: 4.3 });
const slam = createCryingToAngryDeskSlam(actor, { cryAt: 2.5, rageAt: 4.3, surfaceTopY: 1.0, onSurfaceJolt: station.jolt });`,
};

export interface CryingToAngryDeskSlamUrls {
  readonly argue?: string;
  readonly sad?: string;
}

export interface CryingToAngryDeskSlamSources {
  readonly argue: MotionLibrary | THREE.AnimationClip;
  readonly sad: MotionLibrary | THREE.AnimationClip;
}

export interface CryingToAngryDeskSlamCueSpec {
  readonly at: Place;
  readonly yaw?: number;
  readonly hideAt?: number;
  readonly pleadAt?: number;
  readonly cryAt: number;
  readonly rageAt: number;
  readonly rageFade?: number;
}

export interface CryingToAngryDeskSlamFaceSpec {
  readonly cryAt: number;
  readonly rageAt: number;
  readonly pleadBeforeCry?: boolean;
}

export type CryingToAngryDeskSlamPhase = "plead" | "sob" | "rage";

export interface CryingToAngryDeskSlamOptions extends BoneLookup {
  readonly cryAt: number;
  readonly rageAt: number;
  readonly pleadBeforeCry?: boolean;
  readonly surfaceTopY: number;
  readonly slamReachAhead?: number;
  readonly slamPalmOffsetY?: number;
  readonly slamHalfSpan?: number;
  readonly slams?: readonly number[];
  readonly slamCount?: number;
  readonly slamCadence?: number;
  readonly buriedFace?: BuriedFaceUpdateOpts;
  readonly face?: boolean | ActingBeatFaceOptions;
  readonly onSurfaceJolt?: (sinceSlam: number) => void;
}

export interface CryingToAngryDeskSlamFrame {
  readonly phase: CryingToAngryDeskSlamPhase;
  readonly plead: number;
  readonly sob: number;
  readonly cover: number;
  readonly rage: number;
  readonly slam: number;
  readonly slamLift: number;
  readonly sinceSlam: number;
  readonly faceWeights: FaceWeights;
}

export type CryingToAngryDeskSlamHandle = ActingBeatHandle<CryingToAngryDeskSlamFrame> & {
  readonly impactTimes: readonly number[];
};

function isObject3D(value: unknown): value is THREE.Object3D {
  return Boolean(value && typeof value === "object" && (value as THREE.Object3D).isObject3D);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function inferBonePrefix(person: THREE.Object3D, bonePrefix?: string): string {
  if (bonePrefix !== undefined) return bonePrefix;
  if (
    person.getObjectByName(`${DEFAULT_PREFIX}Hips`) ||
    person.getObjectByName(`${DEFAULT_PREFIX}Head`) ||
    person.getObjectByName(`${DEFAULT_PREFIX}LeftHandIndex1`)
  ) {
    return DEFAULT_PREFIX;
  }
  if (
    person.getObjectByName("Hips") ||
    person.getObjectByName("Head") ||
    person.getObjectByName("LeftHandIndex1")
  ) {
    return "";
  }
  return DEFAULT_PREFIX;
}

function hasFaceMorphs(person: THREE.Object3D): boolean {
  let found = false;
  person.traverse((obj) => {
    if (found) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
      found = true;
      return;
    }
    if (mesh.geometry && getLazyMorphRecord(mesh.geometry)) {
      found = true;
    }
  });
  return found;
}

function hasSkinnedHand(person: THREE.Object3D, side: Side, prefix: string): boolean {
  const probeName = `${prefix}${side}HandIndex1`;
  const fingerRe = new RegExp(`^${escapeRegExp(prefix)}${side}Hand(${FINGER_PATTERN})[1-3]$`);
  let found = false;
  person.traverse((node) => {
    if (found || !(node instanceof THREE.SkinnedMesh) || !node.skeleton) return;
    if (node.skeleton.bones.some((b) => b.name === probeName || fingerRe.test(b.name))) {
      found = true;
    }
  });
  return found;
}

function createOpenHand(person: THREE.Object3D, side: Side, prefix: string): (weight: number) => void {
  if (hasSkinnedHand(person, side, prefix)) {
    return openHand(person, side, undefined, { bonePrefix: prefix });
  }
  return () => {};
}

function createPalmTo(
  person: THREE.Object3D,
  side: Side,
  prefix: string,
): (dir: THREE.Vector3, weight?: number) => void {
  const hasPalmBones =
    Boolean(findBone(person, `${side}Hand`, prefix)) &&
    Boolean(findBone(person, `${side}HandMiddle1`, prefix)) &&
    Boolean(findBone(person, `${side}HandIndex1`, prefix)) &&
    Boolean(findBone(person, `${side}HandPinky1`, prefix));
  if (hasPalmBones) {
    return palmTo(person, side, { bonePrefix: prefix });
  }
  return () => {};
}

export function cryingToAngryDeskSlamActsFrom(
  sources: CryingToAngryDeskSlamSources,
): Record<"argue" | "sad", ActSpec>;
export function cryingToAngryDeskSlamActsFrom(
  person: THREE.Object3D,
  sources: CryingToAngryDeskSlamSources,
): Record<"argue" | "sad", ActSpec>;
export function cryingToAngryDeskSlamActsFrom(
  personOrSources: THREE.Object3D | CryingToAngryDeskSlamSources,
  maybeSources?: CryingToAngryDeskSlamSources,
): Record<"argue" | "sad", ActSpec> {
  const sources = isObject3D(personOrSources) ? maybeSources : personOrSources;
  if (!sources) {
    throw new Error("cryingToAngryDeskSlamActsFrom requires { argue, sad } clip sources");
  }
  return {
    argue: { motion: sources.argue, once: false },
    sad: { motion: sources.sad, once: false },
  };
}

export async function cryingToAngryDeskSlamActs(
  urls?: CryingToAngryDeskSlamUrls,
): Promise<Record<"argue" | "sad", ActSpec>>;
export async function cryingToAngryDeskSlamActs(
  person: THREE.Object3D,
  urls?: CryingToAngryDeskSlamUrls,
): Promise<Record<"argue" | "sad", ActSpec>>;
export async function cryingToAngryDeskSlamActs(
  personOrUrls?: THREE.Object3D | CryingToAngryDeskSlamUrls,
  maybeUrls?: CryingToAngryDeskSlamUrls,
): Promise<Record<"argue" | "sad", ActSpec>> {
  const urls = isObject3D(personOrUrls) ? maybeUrls : personOrUrls;
  const [argue, sad] = await Promise.all([
    motionLibrary(urls?.argue ?? WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS.argue.url),
    motionLibrary(urls?.sad ?? WOMAN_CRYING_TO_ANGRY_DESK_SLAM_CLIPS.sad.url),
  ]);
  return cryingToAngryDeskSlamActsFrom({ argue, sad });
}

export function cryingToAngryDeskSlamCues(spec: CryingToAngryDeskSlamCueSpec): Cue[] {
  const stay = spec.yaw === undefined ? {} : { yaw: spec.yaw };
  const cues: Cue[] = [];
  if (spec.hideAt !== undefined) {
    cues.push({ t: spec.hideAt, at: spec.at, act: "argue", ...stay, hide: true });
  }
  if (spec.pleadAt !== undefined) {
    cues.push({ t: spec.pleadAt, at: spec.at, act: "argue", ...stay });
  }
  cues.push({ t: spec.cryAt, at: spec.at, act: "sad", ...stay });
  cues.push({
    t: spec.rageAt,
    at: spec.at,
    act: "argue",
    ...stay,
    fade: spec.rageFade ?? 0.3,
  });
  return cues;
}

export function cryingToAngryDeskSlamFace(
  t: number,
  spec: CryingToAngryDeskSlamFaceSpec,
  opts?: ActingBeatFaceOptions,
): FaceWeights {
  const pleadBeforeCry = spec.pleadBeforeCry ?? true;
  const plead = pleadBeforeCry ? 1 - ramp(t, spec.cryAt, spec.cryAt + 0.3) : 0;
  const talk = plead * (0.5 + 0.5 * Math.sin(t * 13) * Math.sin(t * 5.3));
  const rage = ramp(t, spec.rageAt, spec.rageAt + 0.2);
  const sob = (1 - plead) * (1 - rage);
  const shout = rage * (0.7 + 0.3 * Math.sin(t * 17));
  const weights: FaceWeights = {
    browInnerUp: 0.9 * (1 - rage),
    browDownLeft: 0.25 * plead + rage,
    browDownRight: 0.25 * plead + rage,
    noseSneerLeft: 0.7 * rage,
    noseSneerRight: 0.7 * rage,
    eyeWideLeft: 0.35 * plead + 0.4 * rage,
    eyeWideRight: 0.35 * plead + 0.4 * rage,
    jawOpen: 0.32 * talk + 0.2 * sob + 0.85 * shout,
    mouthFrownLeft: 0.4 + 0.4 * sob,
    mouthFrownRight: 0.4 + 0.4 * sob,
    mouthStretchLeft: 0.3 * sob,
    mouthStretchRight: 0.3 * sob,
    eyeSquintLeft: 0.6 * sob,
    eyeSquintRight: 0.6 * sob,
  };
  return opts?.safeMakeHuman ? clampMakeHumanMouth(weights) : weights;
}

export function createCryingToAngryDeskSlam(
  person: THREE.Object3D,
  opts: CryingToAngryDeskSlamOptions,
): CryingToAngryDeskSlamHandle {
  const resolvedPrefix = inferBonePrefix(person, opts.bonePrefix);
  const lookup: BoneLookup = { bonePrefix: resolvedPrefix };
  const cryAt = opts.cryAt;
  const rageAt = opts.rageAt;
  const pleadBeforeCry = opts.pleadBeforeCry ?? true;
  const surfaceTopY = opts.surfaceTopY;
  const slamReachAhead =
    opts.slamReachAhead ?? WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.slamReachAhead;
  const slamPalmOffsetY =
    opts.slamPalmOffsetY ?? WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.slamPalmOffsetY;
  const slamHalfSpan = opts.slamHalfSpan ?? WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.slamHalfSpan;
  const slamCount = Math.max(
    0,
    Math.trunc(opts.slamCount ?? WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.slamCount),
  );
  const slamCadence = opts.slamCadence ?? WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.slamCadence;

  const impactTimes: readonly number[] = opts.slams
    ? [...opts.slams].sort((a, b) => a - b)
    : Array.from({ length: slamCount }, (_, i) => rageAt + slamCadence * (i + 1));

  const leftArmBone = resolveBone(person, "LeftArm", resolvedPrefix);
  const rightArmBone = resolveBone(person, "RightArm", resolvedPrefix);
  const headBone = resolveBone(person, "Head", resolvedPrefix);
  const sobSpine = bendBone(person, "Spine1", lookup);
  const sobHead = bendBone(person, "Head", lookup);
  const wifeWeeps = buriedFace(person, lookup);

  const armHandles: readonly {
    readonly k: 1 | -1;
    readonly armBone: THREE.Object3D;
    readonly reach: SwingLimbReach;
    readonly open: (weight: number) => void;
    readonly palm: (dir: THREE.Vector3, weight?: number) => void;
  }[] = SLAM_SIDES.map(([side, k]) => ({
    k,
    armBone: side === "Left" ? leftArmBone : rightArmBone,
    reach: swingArmReach(person, side, lookup),
    open: createOpenHand(person, side, resolvedPrefix),
    palm: createPalmTo(person, side, resolvedPrefix),
  }));

  const faceSpec: CryingToAngryDeskSlamFaceSpec = { cryAt, rageAt, pleadBeforeCry };
  const faceOpts: ActingBeatFaceOptions = {
    safeMakeHuman: typeof opts.face === "object" ? opts.face.safeMakeHuman : false,
  };
  const applyFace = opts.face === undefined ? hasFaceMorphs(person) : opts.face !== false;

  const actorPos = new THREE.Vector3();
  const actorQuat = new THREE.Quaternion();
  const actorLeft = new THREE.Vector3();
  const actorFwd = new THREE.Vector3();
  const left = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const headPos = new THREE.Vector3();
  const rightShoulder = new THREE.Vector3();
  const contact = new THREE.Vector3();
  const raised = new THREE.Vector3();
  const reachAt = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const aimAt = new THREE.Vector3();

  const { firstSlamWindup, slamDownLead, slamWindup, slamImpactWindow } =
    WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS;

  const computeSlamLift = (t: number): number => {
    let next: number | undefined;
    for (let i = 0; i < impactTimes.length; i++) {
      if (t < impactTimes[i]!) {
        next = impactTimes[i]!;
        break;
      }
    }
    if (next === undefined) return 0;
    const up =
      next === impactTimes[0]
        ? ramp(t, next - firstSlamWindup, next - slamDownLead)
        : ramp(t, next - slamWindup, next - slamImpactWindow);
    return up * (1 - ramp(t, next - slamImpactWindow, next) ** 2);
  };

  const computeSinceSlam = (t: number): number => {
    for (let i = impactTimes.length - 1; i >= 0; i--) {
      if (t >= impactTimes[i]!) return t - impactTimes[i]!;
    }
    return -1;
  };

  return {
    impactTimes,
    update(t: number): CryingToAngryDeskSlamFrame {
      const plead = pleadBeforeCry ? 1 - ramp(t, cryAt, cryAt + 0.3) : 0;
      const rage = ramp(t, rageAt, rageAt + 0.2);
      const sob = (1 - plead) * (1 - rage);
      const cover = ramp(t, cryAt + 0.05, cryAt + 0.4) * (1 - rage);
      const slam = ramp(t, rageAt, rageAt + 0.24);
      const lift = computeSlamLift(t);
      const since = computeSinceSlam(t);
      const phase: CryingToAngryDeskSlamPhase =
        pleadBeforeCry && t < cryAt ? "plead" : t < rageAt ? "sob" : "rage";

      const faceWeights = cryingToAngryDeskSlamFace(t, faceSpec, faceOpts);
      if (person.visible) {
        if (applyFace) {
          setFace(person, faceWeights);
        }

        if (slam > 0) {
          person.updateMatrixWorld(true);
          person.getWorldPosition(actorPos);
          person.getWorldQuaternion(actorQuat);
          actorLeft.set(1, 0, 0).applyQuaternion(actorQuat).setY(0);
          if (actorLeft.lengthSq() < EPS_SQ) actorLeft.copy(WORLD_LEFT);
          else actorLeft.normalize();
          actorFwd.crossVectors(actorLeft, UP);

          leftArmBone.getWorldPosition(pole);
          rightArmBone.getWorldPosition(rightShoulder);
          left.subVectors(pole, rightShoulder).setY(0);
          if (left.lengthSq() < EPS_SQ) left.copy(actorLeft);
          else left.normalize();
          fwd.crossVectors(left, UP);

          sobSpine(left, slam * (0.42 - 0.5 * lift));
          sobHead(left, -slam * (0.3 - 0.25 * lift));

          person.updateMatrixWorld(true);
          headBone.getWorldPosition(headPos);

          for (let i = 0; i < armHandles.length; i++) {
            const h = armHandles[i]!;
            contact
              .copy(actorPos)
              .addScaledVector(actorFwd, slamReachAhead)
              .addScaledVector(actorLeft, h.k * slamHalfSpan);
            contact.y = surfaceTopY + slamPalmOffsetY;

            raised
              .copy(headPos)
              .addScaledVector(fwd, 0.22)
              .addScaledVector(left, h.k * 0.24);
            raised.y += 0.12;

            reachAt.lerpVectors(contact, raised, lift);
            h.armBone.updateWorldMatrix(true, false);
            h.armBone.getWorldPosition(pole).addScaledVector(left, h.k * 0.35);
            pole.y -= 0.25 * (1 - lift);

            aimAt.copy(reachAt).addScaledVector(fwd, 0.2);
            aimAt.y += 0.16 * lift;

            h.reach(reachAt, pole, slam, aimAt);
            h.open(slam);
            h.palm(DOWN, slam * (1 - lift));
          }
        }

        wifeWeeps(t, cover, opts.buriedFace);
        opts.onSurfaceJolt?.(since);
      }

      return {
        phase,
        plead,
        sob,
        cover,
        rage,
        slam,
        slamLift: lift,
        sinceSlam: since,
        faceWeights,
      };
    },
  };
}
