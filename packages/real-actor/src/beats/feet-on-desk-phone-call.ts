import * as THREE from "three";

import { clampMakeHumanMouth, type FaceWeights } from "../expressions";
import { setFace } from "../face";
import { bendBone, palmTo } from "../ik";
import { type Cue, motionLibrary, type Place, type ActSpec } from "../perform";
import { isolateSharedMaterials, type MotionLibrary } from "../person";
import {
  buildSeatedUpperAct,
  captureFingerRest,
  ramp,
  readHeadBasis,
  relaxFingers,
  resolveBone,
  swingArmReach,
  swingLegReach,
  worldOf,
} from "./shared";
import type {
  ActingBeatCameraPreset,
  ActingBeatClipRef,
  ActingBeatFaceOptions,
  ActingBeatHandle,
  ActingBeatLightingPreset,
  ActingBeatMeta,
  ListenWindow,
  SeatedUpperActOptions,
  Side,
} from "./types";

const VISEMES = [
  "viseme_aa",
  "viseme_O",
  "viseme_E",
  "viseme_SS",
  "viseme_nn",
  "viseme_PP",
  "viseme_I",
  "viseme_DD",
] as const;

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_DOWN = new THREE.Vector3(0, -1, 0);
const IDENTITY_MAT = new THREE.Matrix4();
const EMPTY_FACE: FaceWeights = Object.freeze({});

const SIT_TALK_HEAD_UP = [-0.1477677600112317, 0.8012547541697226, -0.57978922142527] as const;
const SIT_TALK_HEAD_FWD = [0.01285016709341092, 0.5877306691468769, 0.8089546054206114] as const;

const SIT_TALK_FINGER_REL: Readonly<Record<string, readonly [number, number, number, number]>> = {
  LeftHandIndex1: [0.016107221820930478, -0.02433316976369949, -0.014320684320166923, 0.9994715213360976],
  LeftHandIndex2: [0.02253179706117339, -0.004966405409349815, -0.047469952331457274, 0.9986061771954671],
  LeftHandIndex3: [0.0034163657925889114, 0.20612983093110557, 0.5909132909901916, 0.7799489262667347],
  LeftHandMiddle1: [0.03166462710446473, 0.0019550804652083142, -0.05647697915149814, 0.9978997513047524],
  LeftHandMiddle2: [0.0020876225982030946, -0.015261497154984916, -0.02284587618674054, 0.9996203029171865],
  LeftHandMiddle3: [0.0005004894633702244, 0.03299277905382376, 0.6345930950627854, 0.7721417482827929],
  LeftHandRing1: [0.030360034385366864, -0.002883817987333819, -0.09730033464029524, 0.9947877262697052],
  LeftHandRing2: [0.0012310344138662574, -0.01591948236845017, -0.006221590712168269, 0.9998531536309491],
  LeftHandRing3: [-0.004388001750866145, 0.026810234560703528, 0.6535287149988144, 0.7564140591670474],
  LeftHandPinky1: [0.037992667355512405, 0.007126724912543497, -0.19819469943811224, 0.97940014775881],
  LeftHandPinky2: [-0.00047947627368301294, 0.009773074435441637, 0.03620073064538208, 0.9992966382286564],
  LeftHandPinky3: [-0.010216135390594055, -0.08974347616061684, 0.6911628760840288, 0.7170325754513935],
  RightHandIndex1: [-0.010756887611206686, 0.0438771919311571, 0.1811319055626259, 0.9824206169449214],
  RightHandIndex2: [-0.022011721536608544, 0.009184529798481536, 0.019607132376133433, 0.9995232599473488],
  RightHandIndex3: [0.004356584581209103, -0.2051026631380536, 0.6167671483930911, 0.7599422160974706],
  RightHandMiddle1: [-0.02770784250380754, 0.06870894752171185, 0.12755960914194434, 0.9890601196923464],
  RightHandMiddle2: [-0.0006084757197393847, 0.03712779141853596, 0.04054459609591416, 0.9984875026192895],
  RightHandMiddle3: [0.008871135447749529, -0.02594902085057961, 0.658723486854613, 0.7518851878426097],
  RightHandRing1: [-0.022582959405985058, 0.07608455407489863, 0.08567752131213731, 0.9931568186156049],
  RightHandRing2: [-0.00007491267999920788, 0.03899910539722591, 0.05686170021861552, 0.9976201021433737],
  RightHandRing3: [0.013196251260167293, -0.018326470803085127, 0.6769763592640478, 0.7356582641946108],
  RightHandPinky1: [-0.0332989315406866, 0.06139189796998145, -0.010694490311248257, 0.9975008141569456],
  RightHandPinky2: [0.003501934798017262, 0.05314454917195861, 0.07857415099547117, 0.9954845476198911],
  RightHandPinky3: [0.01902715174807849, 0.10082415198275291, 0.7119114011627274, 0.6947335099080094],
};

export const FEET_ON_DESK_PHONE_CALL_CLIPS = {
  sit: {
    key: "sit",
    id: "mixamo:c9ccab1b-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Sitting_With_Breathing_Idle_c9ccab1b.fbx",
    description: "Seated breathing idle used for legs and hips",
  },
  talkSeated: {
    key: "talkSeated",
    id: "mixamo:c9c6500d-b96c-11e4-a802-0aaa78deedf9",
    url: "motion/mixamo/Male_Talking_While_Seated_c9c6500d.fbx",
    inplace: true,
    description: "Seated phone conversation upper body (0..5 s)",
  },
} as const satisfies Record<string, ActingBeatClipRef>;

const NIGHT_LIGHTING: ActingBeatLightingPreset = {
  name: "office-button",
  mood: "night",
  exposure: 1.45,
  grade: "office-night-practical",
  description:
    "Actor-local (+x=left, +y=up, +z=forward) low cool moonlight key outside window with warm overhead spot, desk lamp, and back wall wash on boss",
  lights: [
    { kind: "key", color: "#9db4ff", intensity: 0.12 },
    { kind: "hdri", intensity: 0.5 },
    {
      kind: "practical",
      color: "#ffd7a8",
      intensity: 18,
      positionOffset: [1.88, 2.59, 1.74],
      targetOffset: [-0.05, 0.79, 0.28],
      description: "Ceiling spot on boss",
    },
    {
      kind: "practical",
      color: "#ffe6c4",
      intensity: 2.4,
      positionOffset: [0.26, 2.69, 1.4],
      targetOffset: [0.26, -0.01, 1.4],
      description: "Ceiling panel over desk",
    },
    {
      kind: "practical",
      color: "#ffdcb3",
      intensity: 2.4,
      positionOffset: [-0.05, 2.69, -0.64],
      targetOffset: [-0.05, -0.01, -0.64],
      description: "Ceiling wash on back wall",
    },
    {
      kind: "practical",
      color: "#ffbf70",
      intensity: 5,
      positionOffset: [-0.37, 1.41, 1.5],
      targetOffset: [0.02, 0.74, 0.95],
      description: "Warm desk lamp",
    },
    {
      kind: "practical",
      color: "#8eb2ff",
      intensity: 10,
      positionOffset: [1.37, 2.59, 2.99],
      targetOffset: [1.29, -0.01, 2.81],
      description: "City spill at window",
    },
  ],
};

const DAY_LIGHTING: ActingBeatLightingPreset = {
  name: "hq-day",
  mood: "day",
  exposure: 1.5,
  grade: "office-day-window",
  description:
    "Actor-local (+x=left, +y=up, +z=forward) warm daylight sun key with sky fill, overhead panels, desk lamp, and sunlit carpet bounce",
  lights: [
    { kind: "key", color: "#fff0d8", intensity: 6 },
    { kind: "hdri", intensity: 0.8 },
    {
      kind: "practical",
      color: "#ffd7a8",
      intensity: 15,
      positionOffset: [1.88, 2.59, 1.74],
      targetOffset: [-0.05, 0.79, 0.28],
      description: "Ceiling spot on boss",
    },
    {
      kind: "practical",
      color: "#fff1de",
      intensity: 3.9,
      positionOffset: [0.26, 2.69, 1.4],
      targetOffset: [0.26, -0.01, 1.4],
      description: "Ceiling panel over desk",
    },
    {
      kind: "practical",
      color: "#fff1de",
      intensity: 3.9,
      positionOffset: [-0.05, 2.69, -0.64],
      targetOffset: [-0.05, -0.01, -0.64],
      description: "Ceiling wash on back wall",
    },
    {
      kind: "practical",
      color: "#ffbf70",
      intensity: 5,
      positionOffset: [-0.37, 1.41, 1.5],
      targetOffset: [0.02, 0.74, 0.95],
      description: "Warm desk lamp",
    },
    {
      kind: "practical",
      color: "#f3f1ee",
      intensity: 1,
      positionOffset: [1.11, -0.06, 2.12],
      targetOffset: [1.11, 2.69, 2.12],
      description: "Sunlit carpet bounce onto ceiling",
    },
  ],
};

const CAMERA_PRESET: ActingBeatCameraPreset = {
  name: "button",
  fov: 58,
  offset: [1.95, 1.44, 1.66],
  targetOffset: [-0.02, 0.94, 0.21],
  description:
    "Actor-local front-left 3/4 desk framing (+x=left, +y=up, +z=forward) showing crossed ankles on desk, phone at right ear, and free hand",
};

export const FEET_ON_DESK_PHONE_CALL_PRESETS = {
  id: "feet-on-desk-phone-call",
  cast: "Business_Male_02",
  yaw: -0.4,
  deskHeight: 0.76,
  chairHeight: 1.2,
  phoneHeight: 0.16,
  actorOffsetFromDeskEdgeZ: -0.55,
  camera: CAMERA_PRESET,
  lighting: {
    night: NIGHT_LIGHTING,
    day: DAY_LIGHTING,
  },
  headSheen: {
    materialPattern: /_head$/ as RegExp,
    roughness: 0.5,
    sheen: 0.5,
    sheenRoughness: 0.55,
    sheenColorRgb: [1, 0.8, 0.72] as const,
  },
} as const;

export const FEET_ON_DESK_PHONE_CALL_META: ActingBeatMeta = {
  id: "feet-on-desk-phone-call",
  title: "Feet-on-Desk Phone Call",
  name: "Feet on Desk Phone Call",
  aliases: [
    "boss phone call",
    "recline phone call",
    "feet up on desk",
    "executive call",
    "desk button press",
  ],
  category: "office-power",
  mood: "smug",
  tags: [
    "seated",
    "phone",
    "recline",
    "crossed-ankles",
    "office",
    "desk",
    "talking",
    "laugh",
    "button-press",
  ],
  description:
    "Executive reclined back in a swivel chair with crossed ankles resting on a desk edge, phone held to cheek/ear with talking/laughing ARKit face, optional memo read, and button press.",
  defaultCast: FEET_ON_DESK_PHONE_CALL_PRESETS.cast,
  pairedSet: "film-props/sets/executive-office",
  clips: [FEET_ON_DESK_PHONE_CALL_CLIPS.sit, FEET_ON_DESK_PHONE_CALL_CLIPS.talkSeated],
  cameraPresets: [CAMERA_PRESET],
  lightingPresets: [NIGHT_LIGHTING, DAY_LIGHTING],
  snippet: `const acts = await feetOnDeskPhoneCallActs(boss);\nconst cues = feetOnDeskPhoneCallCues({ at: [0, 0, 0], yaw: 0 });\nconst run = perform(boss, acts, cues);\nconst beat = createFeetOnDeskPhoneCall(boss, { deskTopY, deskNearDistance: 0.55, phoneScreenAxis: "+z", phone, chair });\nrun.at(t);\nbeat.update(t);`,
};

export interface FeetOnDeskPhoneCallClipSources {
  readonly sit: THREE.AnimationClip | MotionLibrary;
  readonly talkSeated: THREE.AnimationClip | MotionLibrary;
}

export interface FeetOnDeskPhoneCallClipUrls {
  readonly sit?: string;
  readonly talkSeated?: string;
}

export interface FeetOnDeskPhoneCallCueSpec {
  readonly from?: number;
  readonly at?: Place;
  readonly yaw?: number;
  readonly act?: string;
  readonly hide?: boolean;
}

export interface FeetOnDeskPhoneCallFaceOptions extends ActingBeatFaceOptions {
  readonly smile?: number;
  readonly talk?: number;
  readonly down?: number;
  readonly laugh?: number;
  readonly mouthOverride?: FaceWeights;
}

export interface FeetOnDeskPressOptions {
  readonly target: THREE.Vector3;
  readonly at: number;
  readonly palmRoll?: number;
  readonly tipScale?: number;
  readonly poleSpace?: "local" | "world";
  readonly wristBackOffset?: number;
  readonly wristUpOffset?: number;
  readonly aimUpOffset?: number;
  readonly buttonDepress?: number;
  readonly fromChest?: THREE.Vector3;
  readonly onButtonImpact?: (push: number, sinceImpact: number) => void;
}

export interface FeetOnDeskPhoneCallOptions {
  readonly deskTopY: number;
  readonly deskEdgeZ?: number;
  readonly deskNearDistance?: number;
  readonly heelInset?: number;
  readonly ankleClearance?: number;
  readonly topAnkleLift?: number;
  readonly topAnkleShift?: number;
  readonly topAnkleForward?: number;
  readonly bottomAnkleShift?: number;
  readonly topLeg?: Side;
  readonly phoneSide?: Side;
  readonly phone?: THREE.Object3D;
  readonly phoneLength?: number;
  readonly phoneScreenAxis?: "-z" | "+z";
  readonly chair?: THREE.Object3D;
  readonly chairFloorY?: number;
  readonly chairOffset?: readonly [number, number, number];
  readonly chairOffsetSpace?: "local" | "world";
  readonly memo?: THREE.Object3D;
  readonly memoVisible?: boolean | ((t: number) => boolean);
  readonly laughStarts?: readonly number[];
  readonly laughDuration?: number;
  readonly listenWindows?: readonly ListenWindow[];
  readonly press?: FeetOnDeskPressOptions;
  readonly reclineRad?: number;
  readonly neckTiltRad?: number;
  readonly headTiltRad?: number;
  readonly tapSpeed?: number;
  readonly tapAmp?: number;
  readonly fingerRelax?: number;
  readonly smile?: number;
  readonly talk?: number;
  readonly face?: boolean | ActingBeatFaceOptions;
  readonly bonePrefix?: string;
}

export interface FeetOnDeskPhoneCallOverride {
  readonly laugh?: number;
  readonly smile?: number;
  readonly talk?: number;
  readonly tip?: number;
  readonly mouthOverride?: FaceWeights;
}

export interface FeetOnDeskPhoneCallFrame {
  readonly laugh: number;
  readonly listening: number;
  readonly agree: number;
  readonly read: number;
  readonly press: number;
  readonly push: number;
  readonly tap: number;
  readonly memoVisible: boolean;
  readonly faceWeights: FaceWeights;
}

export function feetOnDeskPhoneCallActsFrom(
  person: THREE.Object3D,
  clips: FeetOnDeskPhoneCallClipSources,
  opts?: SeatedUpperActOptions,
): { sitTalk: ActSpec } {
  return {
    sitTalk: buildSeatedUpperAct(person, clips.sit, clips.talkSeated, {
      name: opts?.name ?? "sitTalk",
      from: opts?.from ?? 0,
      to: opts?.to ?? 5,
      upperPattern: opts?.upperPattern,
      bonePrefix: opts?.bonePrefix,
      fps: opts?.fps,
    }),
  };
}

export async function feetOnDeskPhoneCallActs(
  person: THREE.Object3D,
  urls?: FeetOnDeskPhoneCallClipUrls,
  opts?: SeatedUpperActOptions,
): Promise<{ sitTalk: ActSpec }> {
  const [sit, talkSeated] = await Promise.all([
    motionLibrary(urls?.sit ?? FEET_ON_DESK_PHONE_CALL_CLIPS.sit.url),
    motionLibrary(urls?.talkSeated ?? FEET_ON_DESK_PHONE_CALL_CLIPS.talkSeated.url),
  ]);
  return feetOnDeskPhoneCallActsFrom(person, { sit, talkSeated }, opts);
}

export function feetOnDeskPhoneCallCues(spec?: FeetOnDeskPhoneCallCueSpec): Cue[] {
  const cue: Cue = {
    t: spec?.from ?? 0,
    at: spec?.at ?? [0, 0, 0],
    act: spec?.act ?? "sitTalk",
    yaw: spec?.yaw ?? FEET_ON_DESK_PHONE_CALL_PRESETS.yaw,
  };
  if (spec?.hide) cue.hide = true;
  return [cue];
}

export function feetOnDeskPhoneCallFace(
  t: number,
  opts?: FeetOnDeskPhoneCallFaceOptions,
): FaceWeights {
  const smile = opts?.smile ?? 0.85;
  const talk = opts?.talk ?? 1;
  const down = opts?.down ?? 0;
  const laugh = opts?.laugh ?? 0;

  const beat = Math.floor(t * 7);
  const open = 0.5 - 0.5 * Math.cos((t * 7 - beat) * Math.PI * 2);
  const phrase = Math.sin(t * 1.7) > 0.75 ? 0.15 : 1;
  const blinkPhase = (((t + 0.3) % 2.9) + 2.9) % 2.9;
  const blink = blinkPhase < 0.12 ? 1 : 0;
  const grin = Math.min(1, smile + 0.5 * laugh);
  const ha = 0.75 + 0.25 * Math.sin(t * 26);

  const weights: FaceWeights = {
    mouthSmileLeft: grin,
    mouthSmileRight: grin * 0.9,
    cheekSquintLeft: grin * 0.6 + 0.4 * laugh,
    cheekSquintRight: grin * 0.55 + 0.4 * laugh,
    eyeSquintLeft: 0.25 + 0.6 * laugh,
    eyeSquintRight: 0.25 + 0.6 * laugh,
    mouthDimpleLeft: 0.3 * grin,
    mouthDimpleRight: 0.3 * grin,
    mouthStretchLeft: 0.3 * laugh,
    mouthStretchRight: 0.3 * laugh,
    mouthUpperUpLeft: 0.6 * laugh,
    mouthUpperUpRight: 0.6 * laugh,
    mouthLowerDownLeft: 0.5 * laugh * ha,
    mouthLowerDownRight: 0.5 * laugh * ha,
    browOuterUpLeft: 0.3,
    browInnerUp: 0.1 + 0.25 * laugh,
    eyeBlinkLeft: blink,
    eyeBlinkRight: blink,
    eyeLookDownLeft: down,
    eyeLookDownRight: down,
  };

  if (opts?.mouthOverride) {
    Object.assign(weights, opts.mouthOverride);
  } else {
    const visemeIdx = (((beat * 5 + (beat >> 2)) % VISEMES.length) + VISEMES.length) % VISEMES.length;
    weights[VISEMES[visemeIdx]!] = talk * phrase * 0.5 * open * (1 - laugh);
    weights.jawOpen = talk * phrase * 0.12 * open * (1 - laugh) + 0.6 * laugh * ha;
  }

  return opts?.safeMakeHuman ? clampMakeHumanMouth(weights) : weights;
}

export function applyBossHeadSheen(
  person: THREE.Object3D,
  materialPattern: string | RegExp = FEET_ON_DESK_PHONE_CALL_PRESETS.headSheen.materialPattern,
): number {
  const matches = (name: string) =>
    typeof materialPattern === "string" ? name === materialPattern : materialPattern.test(name);
  const { roughness, sheen, sheenRoughness, sheenColorRgb } =
    FEET_ON_DESK_PHONE_CALL_PRESETS.headSheen;
  const sheenColor = new THREE.Color(sheenColorRgb[0], sheenColorRgb[1], sheenColorRgb[2]);

  person.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat && matches(mat.name) && !(mat instanceof THREE.MeshPhysicalMaterial)) {
        throw new Error(`Matched material ${mat.name} is not a MeshPhysicalMaterial`);
      }
    }
  });

  const { materials } = isolateSharedMaterials(
    person,
    (_mesh, mat): mat is THREE.MeshPhysicalMaterial =>
      mat instanceof THREE.MeshPhysicalMaterial && matches(mat.name),
    { inPlace: true },
  );

  for (const mat of materials) {
    Object.assign(mat, {
      roughness,
      sheen,
      sheenRoughness,
      sheenColor: sheenColor.clone(),
      sheenColorMap: mat.map,
    });
    mat.needsUpdate = true;
  }
  return materials.length;
}

function setWorldPosition(targetObj: THREE.Object3D, worldPos: THREE.Vector3): void {
  if (targetObj.parent) {
    targetObj.parent.updateWorldMatrix(true, false);
    targetObj.position.copy(worldPos);
    targetObj.parent.worldToLocal(targetObj.position);
  } else {
    targetObj.position.copy(worldPos);
  }
}

export function createFeetOnDeskPhoneCall(
  person: THREE.Object3D,
  opts: FeetOnDeskPhoneCallOptions,
): ActingBeatHandle<FeetOnDeskPhoneCallFrame, FeetOnDeskPhoneCallOverride> {
  const prefix = opts.bonePrefix;
  const { up: headUp0, fwd: headFwd0 } = readHeadBasis(person, prefix);
  const headRight0 = new THREE.Vector3().crossVectors(headFwd0, headUp0).normalize();
  const headBone = resolveBone(person, "Head", prefix);
  const spineBone = resolveBone(person, "Spine", prefix);
  const neckBone = resolveBone(person, "Neck", prefix);

  const spine = bendBone(person, spineBone.name, { bonePrefix: "" });
  const neck = bendBone(person, neckBone.name, { bonePrefix: "" });
  const head = bendBone(person, headBone.name, { bonePrefix: "" });

  const arms = {
    Left: swingArmReach(person, "Left", { bonePrefix: prefix }),
    Right: swingArmReach(person, "Right", { bonePrefix: prefix }),
  };
  const legs = {
    Left: swingLegReach(person, "Left", { bonePrefix: prefix }),
    Right: swingLegReach(person, "Right", { bonePrefix: prefix }),
  };

  const fingerRest = captureFingerRest(person, prefix);
  const relQ = new THREE.Quaternion();
  for (const [bone, bindQ] of fingerRest) {
    const suffix = bone.name.match(/((Left|Right)Hand(?:Index|Middle|Ring|Pinky)[123])$/)?.[1];
    const rel = suffix ? SIT_TALK_FINGER_REL[suffix] : undefined;
    if (rel) {
      relQ.set(rel[0], rel[1], rel[2], rel[3]);
      bindQ.multiply(relQ).normalize();
    }
  }

  const topLeg: Side = opts.topLeg ?? "Right";
  const bottomLeg: Side = topLeg === "Right" ? "Left" : "Right";
  const legMirror = topLeg === "Right" ? 1 : -1;

  const phoneSide: Side = opts.phoneSide ?? "Right";
  const freeSide: Side = phoneSide === "Right" ? "Left" : "Right";
  const phoneSign = phoneSide === "Right" ? 1 : -1;
  const freeAxisSign = freeSide === "Left" ? 1 : -1;
  const phoneScreenFlip = opts.phoneScreenAxis === "+z" ? -1 : 1;

  const headUp = new THREE.Vector3()
    .addScaledVector(headRight0, SIT_TALK_HEAD_UP[0])
    .addScaledVector(headUp0, SIT_TALK_HEAD_UP[1])
    .addScaledVector(headFwd0, SIT_TALK_HEAD_UP[2])
    .normalize();
  const headFwd = new THREE.Vector3()
    .addScaledVector(headRight0, SIT_TALK_HEAD_FWD[0])
    .addScaledVector(headUp0, SIT_TALK_HEAD_FWD[1])
    .addScaledVector(headFwd0, SIT_TALK_HEAD_FWD[2])
    .normalize();

  const pressHandBone = resolveBone(person, `${freeSide}Hand`, prefix);
  const pressHandPrefix = pressHandBone.name.endsWith(`${freeSide}Hand`)
    ? pressHandBone.name.slice(0, -`${freeSide}Hand`.length)
    : prefix;
  const pressHand = bendBone(person, pressHandBone.name, { bonePrefix: "" });
  const pressPalmDown =
    opts.press && opts.press.palmRoll === undefined && freeSide === "Right"
      ? palmTo(person, freeSide, { bonePrefix: pressHandPrefix })
      : null;
  const phonePalmIn = phoneSide === "Left" ? palmTo(person, phoneSide, { bonePrefix: prefix }) : null;

  const heelInset = opts.heelInset ?? 0.12;
  const deskNearDistance = opts.deskNearDistance ?? 0.55;
  const ankleClearance = opts.ankleClearance ?? 0.085;
  const topAnkleLift = opts.topAnkleLift ?? 0.085;
  const topAnkleShift = opts.topAnkleShift ?? 0.16;
  const topAnkleForward = opts.topAnkleForward ?? 0.03;
  const bottomAnkleShift = opts.bottomAnkleShift ?? -0.05;
  const phoneLength = opts.phoneLength ?? FEET_ON_DESK_PHONE_CALL_PRESETS.phoneHeight;
  const reclineRad = opts.reclineRad ?? 0.36;
  const neckTiltRad = opts.neckTiltRad ?? 0.2;
  const headTiltRad = opts.headTiltRad ?? 0.1;
  const tapSpeed = opts.tapSpeed ?? 6.5;
  const tapAmp = opts.tapAmp ?? 0.06;
  const fingerRelax = opts.fingerRelax ?? 0.45;
  const defaultSmile = opts.smile ?? 0.85;
  const defaultTalk = opts.talk ?? 1;
  const laughStarts = opts.laughStarts ?? [];
  const laughDuration = Math.max(1e-4, opts.laughDuration ?? 0.8);
  const listenWindows = opts.listenWindows ?? [];
  const chairOffset = opts.chairOffset ?? ([0, 0, -0.2] as const);
  const chairOffsetSpace = opts.chairOffsetSpace ?? "local";
  const faceEnabled = opts.face !== false;
  const safeMakeHuman = typeof opts.face === "object" ? opts.face.safeMakeHuman : false;

  if (opts.phone) {
    opts.phone.matrixAutoUpdate = false;
  }

  const pressCap = new THREE.Vector3();
  const pressWrist = new THREE.Vector3();
  const pressBack = new THREE.Vector3();

  const q = new THREE.Quaternion();
  const headQ = new THREE.Quaternion();
  const parentQ = new THREE.Quaternion();
  const chairWorldQ = new THREE.Quaternion();
  const actorWorldPos = new THREE.Vector3();
  const left = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const hips = new THREE.Vector3();
  const chest = new THREE.Vector3();
  const headPos = new THREE.Vector3();
  const ankle = new THREE.Vector3();
  const ankleTop = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const hand = new THREE.Vector3();
  const paper = new THREE.Vector3();
  const ear = new THREE.Vector3();
  const upH = new THREE.Vector3();
  const rightH = new THREE.Vector3();
  const fwdH = new THREE.Vector3();
  const earDir = new THREE.Vector3();
  const negEarDir = new THREE.Vector3();
  const bx = new THREE.Vector3();
  const by = new THREE.Vector3();
  const bz = new THREE.Vector3();
  const crossed = new THREE.Vector3();
  const forearm = new THREE.Vector3();
  const chairPos = new THREE.Vector3();
  const phoneMat = new THREE.Matrix4();
  const parentInv = new THREE.Matrix4();

  const computeLaugh = (t: number): number => {
    for (let i = 0; i < laughStarts.length; i += 1) {
      const u = (t - laughStarts[i]!) / laughDuration;
      if (u > 0 && u < 1) return Math.sin(Math.PI * u) ** 0.6;
    }
    return 0;
  };

  return {
    update(t: number, override?: FeetOnDeskPhoneCallOverride): FeetOnDeskPhoneCallFrame {
      let press = 0;
      let push = 0;
      if (opts.press) {
        const pressAt = opts.press.at;
        press = ramp(t, pressAt - 0.5, pressAt - 0.15) * (1 - ramp(t, pressAt + 0.4, pressAt + 0.75));
        push = ramp(t, pressAt - 0.06, pressAt - 0.04) * (1 - ramp(t, pressAt + 0.45, pressAt + 0.6));
      }

      const tip = override?.tip ?? press * (opts.press?.tipScale ?? 1);
      const laugh = override?.laugh ?? computeLaugh(t);
      const read = THREE.MathUtils.smoothstep(Math.sin(t * 1.1 + 0.6), 0.6, 0.9) * (1 - laugh);

      let listening = 0;
      let agree = 0;
      for (let i = 0; i < listenWindows.length; i += 1) {
        const win = listenWindows[i]!;
        const origin = win.phaseOrigin ?? win.start - 0.1;
        const w = ramp(t, win.start, win.start + 0.15) * (1 - ramp(t, win.end, win.end + 0.1));
        if (w > listening) {
          listening = w;
          agree = 0.13 * w * Math.max(0, Math.sin((t - origin) * Math.PI * 4.2));
        }
      }

      const tap = tapAmp * Math.max(0, Math.sin(t * tapSpeed));
      const memoCheck =
        typeof opts.memoVisible === "function"
          ? opts.memoVisible(t)
          : opts.memoVisible !== undefined
            ? opts.memoVisible
            : opts.memo !== undefined && press <= 0;
      const memoShown = person.visible && memoCheck;
      if (opts.memo) opts.memo.visible = memoShown;
      if (opts.phone) opts.phone.visible = person.visible;

      const faceWeights = faceEnabled
        ? feetOnDeskPhoneCallFace(t, {
            smile: override?.smile ?? defaultSmile,
            talk: override?.talk ?? defaultTalk,
            down: 0.4 * read,
            laugh,
            mouthOverride: override?.mouthOverride,
            safeMakeHuman,
          })
        : EMPTY_FACE;

      if (!person.visible) {
        return {
          laugh,
          listening,
          agree,
          read,
          press,
          push,
          tap,
          memoVisible: memoShown,
          faceWeights,
        };
      }

      person.updateMatrixWorld(true);
      person.getWorldQuaternion(q);
      left.set(1, 0, 0).applyQuaternion(q);
      fwd.set(0, 0, 1).applyQuaternion(q);

      worldOf(person, "Hips", hips, prefix);
      if (opts.chair) {
        const floorY = opts.chairFloorY ?? person.getWorldPosition(actorWorldPos).y;
        const [ox, oy, oz] = chairOffset;
        if (chairOffsetSpace === "world") {
          chairPos.set(hips.x + ox, floorY + oy, hips.z + oz);
        } else {
          chairPos.copy(hips).addScaledVector(left, ox).addScaledVector(fwd, oz);
          chairPos.y = floorY + oy;
        }
        setWorldPosition(opts.chair, chairPos);
        const flatWorldActor =
          (!person.parent || person.parent.matrixWorld.equals(IDENTITY_MAT)) &&
          person.rotation.x === 0 &&
          person.rotation.z === 0;
        const actorYaw = flatWorldActor ? person.rotation.y : Math.atan2(fwd.x, fwd.z);
        if (opts.chair.parent) {
          opts.chair.parent.getWorldQuaternion(parentQ);
          chairWorldQ.setFromAxisAngle(WORLD_UP, actorYaw);
          opts.chair.quaternion.copy(parentQ).invert().multiply(chairWorldQ);
        } else {
          opts.chair.rotation.y = actorYaw;
        }
      }

      spine(
        left,
        -reclineRad * (1 - 0.45 * tip) -
          0.06 * laugh -
          0.05 * laugh * Math.max(0, Math.sin(t * 26)) +
          0.02 * Math.sin(t * 1.6),
      );
      spine(fwd, 0.035 * Math.sin(t * 0.9));

      neck(fwd, phoneSign * neckTiltRad);
      head(fwd, phoneSign * headTiltRad);

      const nod = 0.035 * Math.sin(t * 7) * (1 - laugh);

      head(
        left,
        (0.22 * read - 0.16 * (1 - read)) * (1 - tip) - 0.15 * tip - 0.12 * laugh + nod + agree,
      );
      head(WORLD_UP, 0.09 * Math.sin(t * 0.8 + 1));

      worldOf(person, "Hips", hips, prefix);
      if (opts.deskEdgeZ !== undefined && Math.abs(fwd.z) > 0.25) {
        ankle
          .copy(hips)
          .addScaledVector(fwd, (opts.deskEdgeZ + Math.sign(fwd.z) * heelInset - hips.z) / fwd.z);
      } else {
        ankle.copy(hips).addScaledVector(fwd, deskNearDistance + heelInset);
      }
      ankle.addScaledVector(left, bottomAnkleShift * legMirror);
      ankle.y = opts.deskTopY + ankleClearance;

      pole
        .copy(hips)
        .addScaledVector(fwd, 0.4)
        .addScaledVector(WORLD_UP, 0.6)
        .addScaledVector(left, 0.08 * legMirror);
      legs[bottomLeg](
        ankle,
        pole,
        1,
        aim.copy(ankle).addScaledVector(WORLD_UP, 0.25).addScaledVector(fwd, 0.1),
      );

      ankleTop
        .copy(ankle)
        .addScaledVector(left, topAnkleShift * legMirror)
        .addScaledVector(fwd, topAnkleForward);
      ankleTop.y += topAnkleLift;
      pole.addScaledVector(left, -0.2 * legMirror);
      legs[topLeg](
        ankleTop,
        pole,
        1,
        aim.copy(ankleTop).addScaledVector(WORLD_UP, 0.25).addScaledVector(fwd, 0.08 + tap),
      );

      worldOf(person, "Spine2", chest, prefix);
      worldOf(person, "Head", headPos, prefix);

      if (memoShown) {
        paper
          .copy(chest)
          .addScaledVector(fwd, 0.36)
          .addScaledVector(WORLD_UP, -0.02 + 0.01 * Math.sin(t * 1.3))
          .addScaledVector(left, freeAxisSign * 0.17);
        if (opts.memo) {
          setWorldPosition(opts.memo, paper);
          opts.memo.lookAt(headPos);
        }
        hand
          .copy(paper)
          .addScaledVector(left, freeAxisSign * 0.11)
          .addScaledVector(WORLD_UP, -0.07);
        pole
          .copy(chest)
          .addScaledVector(left, freeAxisSign * 0.45)
          .addScaledVector(WORLD_UP, -0.35)
          .addScaledVector(fwd, -0.1);
        arms[freeSide](hand, pole, 1, aim.copy(paper).addScaledVector(WORLD_UP, 0.12));
      }

      headBone.getWorldQuaternion(headQ);
      upH.copy(headUp).applyQuaternion(headQ);
      fwdH.copy(headFwd).applyQuaternion(headQ);
      rightH.crossVectors(fwdH, upH).normalize();
      earDir.copy(rightH).multiplyScalar(phoneSign);

      by.copy(upH).multiplyScalar(0.75).addScaledVector(fwdH, -0.65).normalize();
      bx.crossVectors(by, earDir).normalize();
      bz.crossVectors(bx, by);

      ear
        .copy(headPos)
        .addScaledVector(upH, 0.01)
        .addScaledVector(earDir, 0.12)
        .addScaledVector(fwdH, 0.1);
      hand.copy(ear).addScaledVector(by, -0.07).addScaledVector(earDir, 0.03);
      pole
        .copy(chest)
        .addScaledVector(left, (phoneSide === "Left" ? -0.55 : -0.45) * phoneSign)
        .addScaledVector(WORLD_UP, -0.4)
        .addScaledVector(fwd, phoneSide === "Left" ? -0.12 : 0.05);
      arms[phoneSide](hand, pole, 1, aim.copy(hand).addScaledVector(by, 0.2));
      phonePalmIn?.(negEarDir.copy(earDir).negate(), 1);

      if (opts.phone) {
        if (phoneScreenFlip < 0) {
          bx.negate();
          bz.negate();
        }
        worldOf(person, `${phoneSide}Hand`, hand, prefix);
        hand
          .lerp(worldOf(person, `${phoneSide}HandMiddle1`, aim, prefix), 0.6)
          .addScaledVector(earDir, -0.015);
        const phoneBaseOffset = phoneSide === "Left" ? -phoneLength * 0.22 : -phoneLength / 2;
        phoneMat.makeBasis(bx, by, bz).setPosition(hand.addScaledVector(by, phoneBaseOffset));
        if (opts.phone.parent) {
          opts.phone.parent.updateWorldMatrix(true, false);
        }
        if (opts.phone.parent && !opts.phone.parent.matrixWorld.equals(IDENTITY_MAT)) {
          parentInv.copy(opts.phone.parent.matrixWorld).invert();
          opts.phone.matrix.multiplyMatrices(parentInv, phoneMat);
        } else {
          opts.phone.matrix.copy(phoneMat);
        }
        opts.phone.matrixWorldNeedsUpdate = true;
      }

      relaxFingers(person, fingerRelax, fingerRest, prefix);

      if (faceEnabled) {
        setFace(person, faceWeights);
      }

      if (press > 0 && opts.press) {
        const pressAt = opts.press.at;
        pressCap.copy(opts.press.target);
        pressCap.y += opts.press.aimUpOffset ?? 0.05;
        const pressChest = opts.press.fromChest ?? chest;
        pressBack.set(pressChest.x - opts.press.target.x, 0, pressChest.z - opts.press.target.z);
        if (pressBack.lengthSq() < 1e-12) {
          pressBack.copy(fwd).negate().setY(0);
        }
        pressBack.normalize();
        pressWrist.copy(pressCap).addScaledVector(pressBack, opts.press.wristBackOffset ?? 0.12);
        pressWrist.y += opts.press.wristUpOffset ?? 0.06;

        const poleSpace = opts.press.poleSpace ?? "local";
        worldOf(person, `${freeSide}Arm`, pole, prefix);
        if (poleSpace === "world") {
          pole.x += freeAxisSign * 0.3;
          pole.y -= 0.4;
        } else {
          pole.addScaledVector(left, freeAxisSign * 0.3).y -= 0.4;
        }
        const windUp = ramp(t, pressAt - 0.5, pressAt - 0.16);
        const slam = ramp(t, pressAt - 0.13, pressAt - 0.04) ** 2;
        const depress = opts.press.buttonDepress ?? 0.025;
        crossed.copy(pressWrist).y += 0.3 * windUp * (1 - slam) - depress * push;
        arms[freeSide](crossed, pole, press, pressCap);
        if (pressPalmDown) {
          pressPalmDown(WORLD_DOWN, press);
        } else {
          worldOf(person, `${freeSide}HandMiddle1`, forearm, prefix)
            .sub(worldOf(person, `${freeSide}Hand`, chest, prefix))
            .normalize();
          const palmRoll = opts.press.palmRoll ?? -1.6;
          pressHand(forearm, freeAxisSign * palmRoll * press);
        }
        person.updateMatrixWorld(true);
      }
      opts.press?.onButtonImpact?.(push, t - (opts.press.at - 0.04));

      return {
        laugh,
        listening,
        agree,
        read,
        press,
        push,
        tap,
        memoVisible: memoShown,
        faceWeights,
      };
    },
  };
}
