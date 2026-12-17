import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";

import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { BVHLoader } from "three/addons/loaders/BVHLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { resetToBindPose } from "../src/fortnite-dances/engine";
import { relativePos, relativeQuat } from "../src/fortnite-dances/hands";

const CANONICAL_BONES = [
  "mixamorigHips",
  "mixamorigSpine",
  "mixamorigSpine1",
  "mixamorigSpine2",
  "mixamorigNeck",
  "mixamorigHead",
  "mixamorigLeftUpLeg",
  "mixamorigRightUpLeg",
  "mixamorigLeftLeg",
  "mixamorigRightLeg",
  "mixamorigLeftFoot",
  "mixamorigRightFoot",
  "mixamorigLeftToeBase",
  "mixamorigRightToeBase",
  "mixamorigLeftShoulder",
  "mixamorigRightShoulder",
  "mixamorigLeftArm",
  "mixamorigRightArm",
  "mixamorigLeftForeArm",
  "mixamorigRightForeArm",
  "mixamorigLeftHand",
  "mixamorigRightHand",
  "mixamorigLeftHandMiddle1",
  "mixamorigRightHandMiddle1",
  "mixamorigLeftHandMiddle2",
  "mixamorigRightHandMiddle2",
  "mixamorigLeftHandMiddle3",
  "mixamorigRightHandMiddle3",
  "mixamorigLeftHandIndex1",
  "mixamorigRightHandIndex1",
  "mixamorigLeftHandIndex2",
  "mixamorigRightHandIndex2",
  "mixamorigLeftHandIndex3",
  "mixamorigRightHandIndex3",
  "mixamorigLeftHandRing1",
  "mixamorigRightHandRing1",
  "mixamorigLeftHandRing2",
  "mixamorigRightHandRing2",
  "mixamorigLeftHandRing3",
  "mixamorigRightHandRing3",
  "mixamorigLeftHandPinky1",
  "mixamorigRightHandPinky1",
  "mixamorigLeftHandPinky2",
  "mixamorigRightHandPinky2",
  "mixamorigLeftHandPinky3",
  "mixamorigRightHandPinky3",
  "mixamorigLeftHandThumb1",
  "mixamorigRightHandThumb1",
  "mixamorigLeftHandThumb2",
  "mixamorigRightHandThumb2",
  "mixamorigLeftHandThumb3",
  "mixamorigRightHandThumb3",
] as const;

const CANONICAL_PARENT: Record<string, string | null> = {
  mixamorigHips: null,
  mixamorigSpine: "mixamorigHips",
  mixamorigSpine1: "mixamorigSpine",
  mixamorigSpine2: "mixamorigSpine1",
  mixamorigNeck: "mixamorigSpine2",
  mixamorigHead: "mixamorigNeck",
  mixamorigLeftUpLeg: "mixamorigHips",
  mixamorigRightUpLeg: "mixamorigHips",
  mixamorigLeftLeg: "mixamorigLeftUpLeg",
  mixamorigRightLeg: "mixamorigRightUpLeg",
  mixamorigLeftFoot: "mixamorigLeftLeg",
  mixamorigRightFoot: "mixamorigRightLeg",
  mixamorigLeftToeBase: "mixamorigLeftFoot",
  mixamorigRightToeBase: "mixamorigRightFoot",
  mixamorigLeftShoulder: "mixamorigSpine2",
  mixamorigRightShoulder: "mixamorigSpine2",
  mixamorigLeftArm: "mixamorigLeftShoulder",
  mixamorigRightArm: "mixamorigRightShoulder",
  mixamorigLeftForeArm: "mixamorigLeftArm",
  mixamorigRightForeArm: "mixamorigRightArm",
  mixamorigLeftHand: "mixamorigLeftForeArm",
  mixamorigRightHand: "mixamorigRightForeArm",
  mixamorigLeftHandMiddle1: "mixamorigLeftHand",
  mixamorigRightHandMiddle1: "mixamorigRightHand",
  mixamorigLeftHandMiddle2: "mixamorigLeftHandMiddle1",
  mixamorigRightHandMiddle2: "mixamorigRightHandMiddle1",
  mixamorigLeftHandMiddle3: "mixamorigLeftHandMiddle2",
  mixamorigRightHandMiddle3: "mixamorigRightHandMiddle2",
  mixamorigLeftHandIndex1: "mixamorigLeftHand",
  mixamorigRightHandIndex1: "mixamorigRightHand",
  mixamorigLeftHandIndex2: "mixamorigLeftHandIndex1",
  mixamorigRightHandIndex2: "mixamorigRightHandIndex1",
  mixamorigLeftHandIndex3: "mixamorigLeftHandIndex2",
  mixamorigRightHandIndex3: "mixamorigRightHandIndex2",
  mixamorigLeftHandRing1: "mixamorigLeftHand",
  mixamorigRightHandRing1: "mixamorigRightHand",
  mixamorigLeftHandRing2: "mixamorigLeftHandRing1",
  mixamorigRightHandRing2: "mixamorigRightHandRing1",
  mixamorigLeftHandRing3: "mixamorigLeftHandRing2",
  mixamorigRightHandRing3: "mixamorigRightHandRing2",
  mixamorigLeftHandPinky1: "mixamorigLeftHand",
  mixamorigRightHandPinky1: "mixamorigRightHand",
  mixamorigLeftHandPinky2: "mixamorigLeftHandPinky1",
  mixamorigRightHandPinky2: "mixamorigRightHandPinky1",
  mixamorigLeftHandPinky3: "mixamorigLeftHandPinky2",
  mixamorigRightHandPinky3: "mixamorigRightHandPinky2",
  mixamorigLeftHandThumb1: "mixamorigLeftHand",
  mixamorigRightHandThumb1: "mixamorigRightHand",
  mixamorigLeftHandThumb2: "mixamorigLeftHandThumb1",
  mixamorigRightHandThumb2: "mixamorigRightHandThumb1",
  mixamorigLeftHandThumb3: "mixamorigLeftHandThumb2",
  mixamorigRightHandThumb3: "mixamorigRightHandThumb2",
};

function resolveNearestAncestorBone<T>(
  boneName: string,
  lookup: Map<string, T>,
): { name: string; value: T } | null {
  let cur: string | null | undefined = boneName;
  while (cur) {
    const val = lookup.get(cur);
    if (val !== undefined) return { name: cur, value: val };
    cur = CANONICAL_PARENT[cur] ?? null;
  }
  return null;
}

const LEG_CHAINS = [
  ["mixamorigLeftUpLeg", "mixamorigLeftLeg", "mixamorigLeftFoot"],
  ["mixamorigRightUpLeg", "mixamorigRightLeg", "mixamorigRightFoot"],
] as const;

const ALIGN_CHILD_PREF: Record<string, string> = {
  mixamorigLeftUpLeg: "mixamorigLeftLeg",
  mixamorigRightUpLeg: "mixamorigRightLeg",
  mixamorigLeftLeg: "mixamorigLeftFoot",
  mixamorigRightLeg: "mixamorigRightFoot",
  mixamorigLeftArm: "mixamorigLeftForeArm",
  mixamorigRightArm: "mixamorigRightForeArm",
  mixamorigLeftForeArm: "mixamorigLeftHand",
  mixamorigRightForeArm: "mixamorigRightHand",
  mixamorigLeftHand: "mixamorigLeftHandMiddle1",
  mixamorigRightHand: "mixamorigRightHandMiddle1",
};

const HELP_TEXT = `pack-fortnite-dance.ts — Extract canonical 52-bone Fortnite dance data from GLB/GLTF/FBX/BVH or pose JSON.

Usage:
  bun packages/real-actor/scripts/pack-fortnite-dance.ts --in <file> --list
  bun packages/real-actor/scripts/pack-fortnite-dance.ts --in <file> --id <slug> --out <path> [options]
  bun packages/real-actor/scripts/pack-fortnite-dance.ts --from-pose-json <file> --id <slug> --out <path> [options]

Options:
  --in <file>             Input 3D animation file (.glb, .gltf, .fbx, .bvh)
  --from-pose-json <file> Input keyframe pose JSON (Euler degrees or quats per bone)
  --list                  Inspect clips and mapped skeleton bones, then exit
  --id <slug>             Dance slug (e.g. floss, take-the-l, get-griddy)
  --clip <nameOrIndex>    Clip name (exact or substring) or 0-based index (default: 0)
  --out <path>            Output TypeScript file path (e.g. .../dances/floss-data.ts)
  --export-name <NAME>    Exported const name (default: <UPPER_SNAKE_ID>_DATA)
  --fps <number>          Target sample rate in frames/sec (default: 30)
  --start <sec>           Start trim time in seconds (default: 0)
  --end <sec>             End trim time in seconds (default: clip duration)
  --mirror                Mirror animation left <-> right across YZ plane
  --yaw-deg <deg>         Additional canonical yaw rotation in degrees (default: 0)
  --rig-root <name>       Restrict bone mapping to subtree under named rig root
  --no-auto-orient        Disable automatic +Y-up / +Z-forward canonicalization
  --keep-xz               Keep raw hips XZ offset relative to rest pose
  --center-xz             Center hips XZ around trajectory mean instead of frame 0
  --help, -h              Show this help
`;

interface CliArgs {
  inFile?: string;
  poseJsonFile?: string;
  list: boolean;
  id?: string;
  clip?: string;
  outFile?: string;
  exportName?: string;
  fps: number;
  start?: number;
  end?: number;
  mirror: boolean;
  yawDeg: number;
  rigRoot?: string;
  autoOrient: boolean;
  xzMode: "zero-start" | "keep" | "center";
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    list: false,
    fps: 30,
    mirror: false,
    yawDeg: 0,
    autoOrient: true,
    xzMode: "zero-start",
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--list") args.list = true;
    else if (a === "--mirror") args.mirror = true;
    else if (a === "--no-auto-orient") args.autoOrient = false;
    else if (a === "--keep-xz") args.xzMode = "keep";
    else if (a === "--center-xz") args.xzMode = "center";
    else if (a === "--in") args.inFile = argv[++i];
    else if (a === "--from-pose-json") args.poseJsonFile = argv[++i];
    else if (a === "--id") args.id = argv[++i];
    else if (a === "--clip") args.clip = argv[++i];
    else if (a === "--out") args.outFile = argv[++i];
    else if (a === "--export-name") args.exportName = argv[++i];
    else if (a === "--fps") args.fps = Number(argv[++i]);
    else if (a === "--start") args.start = Number(argv[++i]);
    else if (a === "--end") args.end = Number(argv[++i]);
    else if (a === "--yaw-deg") args.yawDeg = Number(argv[++i]);
    else if (a === "--rig-root") args.rigRoot = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

const MMD_EXACT_MAP: Record<string, string> = {
  センター: "mixamorigHips",
  下半身: "mixamorigHips",
  腰: "mixamorigHips",
  上半身: "mixamorigSpine",
  上半身2: "mixamorigSpine2",
  首: "mixamorigNeck",
  頭: "mixamorigHead",
  左肩: "mixamorigLeftShoulder",
  右肩: "mixamorigRightShoulder",
  左腕: "mixamorigLeftArm",
  右腕: "mixamorigRightArm",
  左ひじ: "mixamorigLeftForeArm",
  右ひじ: "mixamorigRightForeArm",
  左手首: "mixamorigLeftHand",
  右手首: "mixamorigRightHand",
  左足: "mixamorigLeftUpLeg",
  右足: "mixamorigRightUpLeg",
  左ひざ: "mixamorigLeftLeg",
  右ひざ: "mixamorigRightLeg",
  左足首: "mixamorigLeftFoot",
  右足首: "mixamorigRightFoot",
  左つま先: "mixamorigLeftToeBase",
  右つま先: "mixamorigRightToeBase",
};

function buildExactDictionary(): Map<string, string> {
  const map = new Map<string, string>();
  const add = (key: string, target: string) => map.set(key.toLowerCase(), target);

  for (const bone of CANONICAL_BONES) {
    add(bone, bone);
    const short = bone.replace(/^mixamorig/, "");
    add(short, bone);
    add(`mixamorig:${short}`, bone);
    add(`mixamorig_${short}`, bone);
  }

  const ueCore: [string, string][] = [
    ["pelvis", "mixamorigHips"],
    ["hips", "mixamorigHips"],
    ["hip", "mixamorigHips"],
    ["root_hips", "mixamorigHips"],
    ["bip_pelvis", "mixamorigHips"],
    ["bip01_pelvis", "mixamorigHips"],
    ["bip001_pelvis", "mixamorigHips"],
    ["def-hips", "mixamorigHips"],
    ["def-spine", "mixamorigSpine"],
    ["spine", "mixamorigSpine"],
    ["torso", "mixamorigSpine"],
    ["spine_01", "mixamorigSpine"],
    ["spine01", "mixamorigSpine"],
    ["spine_0", "mixamorigSpine"],
    ["bip_spine", "mixamorigSpine"],
    ["bip_spine_0", "mixamorigSpine"],
    ["bip01_spine", "mixamorigSpine"],
    ["bip001_spine", "mixamorigSpine"],
    ["def-spine001", "mixamorigSpine"],
    ["def-spine.001", "mixamorigSpine"],
    ["spine1", "mixamorigSpine1"],
    ["spine_02", "mixamorigSpine1"],
    ["spine02", "mixamorigSpine1"],
    ["spine_1", "mixamorigSpine1"],
    ["chest", "mixamorigSpine1"],
    ["bip_spine1", "mixamorigSpine1"],
    ["bip_spine_1", "mixamorigSpine1"],
    ["bip01_spine1", "mixamorigSpine1"],
    ["bip001_spine1", "mixamorigSpine1"],
    ["def-spine002", "mixamorigSpine1"],
    ["def-spine.002", "mixamorigSpine1"],
    ["spine2", "mixamorigSpine2"],
    ["spine_03", "mixamorigSpine2"],
    ["spine03", "mixamorigSpine2"],
    ["spine_04", "mixamorigSpine2"],
    ["spine04", "mixamorigSpine2"],
    ["spine_05", "mixamorigSpine2"],
    ["spine05", "mixamorigSpine2"],
    ["spine_2", "mixamorigSpine2"],
    ["spine_3", "mixamorigSpine2"],
    ["upperchest", "mixamorigSpine2"],
    ["upper_chest", "mixamorigSpine2"],
    ["bip_spine2", "mixamorigSpine2"],
    ["bip_spine3", "mixamorigSpine2"],
    ["bip_spine4", "mixamorigSpine2"],
    ["bip_spine_2", "mixamorigSpine2"],
    ["bip_spine_3", "mixamorigSpine2"],
    ["bip01_spine2", "mixamorigSpine2"],
    ["bip01_spine3", "mixamorigSpine2"],
    ["bip01_spine4", "mixamorigSpine2"],
    ["bip001_spine2", "mixamorigSpine2"],
    ["def-spine003", "mixamorigSpine2"],
    ["def-spine.003", "mixamorigSpine2"],
    ["neck", "mixamorigNeck"],
    ["neck_0", "mixamorigNeck"],
    ["neck_01", "mixamorigNeck"],
    ["neck01", "mixamorigNeck"],
    ["neck1", "mixamorigNeck"],
    ["bip_neck", "mixamorigNeck"],
    ["bip_neck1", "mixamorigNeck"],
    ["bip01_neck", "mixamorigNeck"],
    ["bip01_neck1", "mixamorigNeck"],
    ["bip001_neck", "mixamorigNeck"],
    ["def-neck", "mixamorigNeck"],
    ["head", "mixamorigHead"],
    ["head_0", "mixamorigHead"],
    ["head1", "mixamorigHead"],
    ["bip_head", "mixamorigHead"],
    ["bip_head1", "mixamorigHead"],
    ["bip01_head", "mixamorigHead"],
    ["bip01_head1", "mixamorigHead"],
    ["bip001_head", "mixamorigHead"],
    ["azribnd_c_pelvis1", "mixamorigHips"],
    ["azribnd_c_spine1", "mixamorigSpine"],
    ["azribnd_c_spine2", "mixamorigSpine1"],
    ["azribnd_c_spine3", "mixamorigSpine2"],
    ["azribnd_c_spine4", "mixamorigSpine2"],
    ["azribnd_c_neck1", "mixamorigNeck"],
    ["azribnd_c_head", "mixamorigHead"],
    ["def-head", "mixamorigHead"],
  ];
  for (const [k, v] of ueCore) add(k, v);

  const sideTemplates: [string, string][] = [
    ["thigh", "UpLeg"],
    ["upleg", "UpLeg"],
    ["upperleg", "UpLeg"],
    ["upper_leg", "UpLeg"],
    ["leg_upper", "UpLeg"],
    ["hip", "UpLeg"],
    ["calf", "Leg"],
    ["shin", "Leg"],
    ["leg", "Leg"],
    ["lowerleg", "Leg"],
    ["lower_leg", "Leg"],
    ["leg_lower", "Leg"],
    ["knee", "Leg"],
    ["foot", "Foot"],
    ["ankle", "Foot"],
    ["ball", "ToeBase"],
    ["toe", "ToeBase"],
    ["toes", "ToeBase"],
    ["toebase", "ToeBase"],
    ["toe0", "ToeBase"],
    ["clavicle", "Shoulder"],
    ["shoulder", "Shoulder"],
    ["collar", "Shoulder"],
    ["upperarm", "Arm"],
    ["upper_arm", "Arm"],
    ["arm_upper", "Arm"],
    ["arm", "Arm"],
    ["shldr", "Arm"],
    ["lowerarm", "ForeArm"],
    ["lower_arm", "ForeArm"],
    ["arm_lower", "ForeArm"],
    ["forearm", "ForeArm"],
    ["elbow", "ForeArm"],
    ["hand", "Hand"],
    ["wrist", "Hand"],
  ];

  for (const [alias, mixPart] of sideTemplates) {
    for (const [sideFull, sideShort] of [
      ["Left", "l"],
      ["Right", "r"],
    ] as const) {
      const target = `mixamorig${sideFull}${mixPart}`;
      const sl = sideFull.toLowerCase();
      add(`${alias}_${sideShort}`, target);
      add(`${alias}.${sideShort}`, target);
      add(`${sideShort}_${alias}`, target);
      add(`${sideShort}.${alias}`, target);
      add(`${sl}${alias}`, target);
      add(`${sl}_${alias}`, target);
      add(`${alias}_${sl}`, target);
      add(`bip_${alias}_${sideShort}`, target);
      add(`bip_${sideShort}_${alias}`, target);
      add(`bip01_${sideShort}_${alias}`, target);
      add(`bip001_${sideShort}_${alias}`, target);
      add(`def-${alias}.${sideShort}`, target);
      add(`def-${alias}${sideShort}`, target);
      add(`def-${alias}_${sideShort}`, target);
    }
  }

  const fingerDefs: [string, string, number][] = [
    ["thumb", "Thumb", 0],
    ["index", "Index", 1],
    ["middle", "Middle", 2],
    ["ring", "Ring", 3],
    ["pinky", "Pinky", 4],
    ["little", "Pinky", 4],
  ];

  for (const [fAlias, fMix, valveIdx] of fingerDefs) {
    for (const [sideFull, sideShort] of [
      ["Left", "l"],
      ["Right", "r"],
    ] as const) {
      const sl = sideFull.toLowerCase();
      for (let seg = 1; seg <= 3; seg++) {
        const target = `mixamorig${sideFull}Hand${fMix}${seg}`;
        const seg0 = seg - 1;
        add(`${fAlias}_0${seg}_${sideShort}`, target);
        add(`${fAlias}_${seg}_${sideShort}`, target);
        add(`${fAlias}${seg}_${sideShort}`, target);
        add(`${fAlias}_0${seg}.${sideShort}`, target);
        add(`finger_${fAlias}_${seg0}_${sideShort}`, target);
        add(`finger_${fAlias}_${seg}_${sideShort}`, target);
        add(`bip_${fAlias}_${seg0}_${sideShort}`, target);
        add(`bip_${sideShort}_finger${valveIdx}${seg0 > 0 ? seg0 : ""}`, target);
        add(`bip01_${sideShort}_finger${valveIdx}${seg0 > 0 ? seg0 : ""}`, target);
        add(`bip001_${sideShort}_finger${valveIdx}${seg0 > 0 ? seg0 : ""}`, target);
        add(`def-f_${fAlias}.0${seg}.${sideShort}`, target);
        add(`def-f_${fAlias}0${seg}${sideShort}`, target);
        add(`def-${fAlias}.0${seg}.${sideShort}`, target);
        add(`def-${fAlias}0${seg}${sideShort}`, target);
        add(`${sl}hand${fAlias}${seg}`, target);
        add(`${sl}_${fAlias}${seg}`, target);
        add(`${sl}${fAlias}${seg}`, target);
      }
    }
  }

    const azriSide: [string, string][] = [
      ["clav1", "Shoulder"],
      ["arm1", "Arm"],
      ["arm2", "ForeArm"],
      ["arm3", "Hand"],
      ["leg1", "UpLeg"],
      ["leg2", "Leg"],
      ["leg3", "Foot"],
      ["toe1", "ToeBase"],
    ];
    for (const [azriPart, mixPart] of azriSide) {
      add(`azribnd_l_${azriPart}`, `mixamorigLeft${mixPart}`);
      add(`azribnd_r_${azriPart}`, `mixamorigRight${mixPart}`);
    }
    for (const [fAlias, fMix, offset] of [
      ["thumb", "Thumb", 0],
      ["index", "Index", 1],
      ["middle", "Middle", 1],
      ["ring", "Ring", 1],
      ["pinky", "Pinky", 1],
    ] as const) {
      for (let seg = 1; seg <= 3; seg++) {
        add(`azribnd_l_${fAlias}${seg + offset}`, `mixamorigLeftHand${fMix}${seg}`);
        add(`azribnd_r_${fAlias}${seg + offset}`, `mixamorigRightHand${fMix}${seg}`);
      }
    }

  return map;
}

const BONE_DICT = buildExactDictionary();

function stripNamespace(raw: string): string {
  let s = raw.trim();
  const pipe = s.lastIndexOf("|");
  if (pipe >= 0) s = s.slice(pipe + 1);
  const slash = s.lastIndexOf("/");
  if (slash >= 0) s = s.slice(slash + 1);
  s = s.replace(/^valvebiped\.?/i, "");
  s = s.replace(/^azri:bnd_/i, "azribnd_");
  s = s.replace(/^mixamorig\d*[:_]?/i, "mixamorig");
  const colon = s.lastIndexOf(":");
  if (colon >= 0) s = s.slice(colon + 1);
  return s;
}

function stripSketchfabSuffix(lower: string): string {
  const withoutSkin = lower.replace(/_(?:[fm]_(?:med|lrg|sml)|sk)_.*$/, "");
  if (withoutSkin !== lower && BONE_DICT.has(withoutSkin)) return withoutSkin;

  const withoutSingle = withoutSkin.replace(/_\d+$/, "");
  if (withoutSingle !== withoutSkin && BONE_DICT.has(withoutSingle)) return withoutSingle;

  const withoutDouble = withoutSkin.replace(/_\d+_\d+$/, "");
  if (withoutDouble !== withoutSkin && BONE_DICT.has(withoutDouble)) return withoutDouble;

  return withoutDouble !== withoutSkin ? withoutDouble : withoutSingle;
}

function mapBoneNameToCanonical(rawName: string): string | null {
  if (MMD_EXACT_MAP[rawName]) return MMD_EXACT_MAP[rawName]!;

  const cleaned = stripNamespace(rawName);
  const lower = cleaned.toLowerCase();
  if (BONE_DICT.has(lower)) return BONE_DICT.get(lower)!;

  const noSuffix = stripSketchfabSuffix(lower);
  if (BONE_DICT.has(noSuffix)) return BONE_DICT.get(noSuffix)!;

  const noOrgMch = noSuffix.replace(/^(org-|mch-|jnt_|bn_|b_|sk_)/, "");
  if (BONE_DICT.has(noOrgMch)) return BONE_DICT.get(noOrgMch)!;

  const collapsed = noOrgMch.replace(/[.\-\s]+/g, "_");
  if (BONE_DICT.has(collapsed)) return BONE_DICT.get(collapsed)!;

  return null;
}

function isRootHipsFallbackName(rawName: string): boolean {
  const lower = stripNamespace(rawName).toLowerCase();
  const base = lower.replace(/_\d+_\d+$/, "").replace(/_\d+$/, "");
  return base === "root";
}

function isHigherChestSpine(rawName: string): boolean {
  const lower = stripNamespace(rawName).toLowerCase();
  const base = lower.replace(/_(?:[fm]_(?:med|lrg|sml)|sk)_.*$/, "").replace(/_\d+_\d+$/, "").replace(/_\d+$/, "");
  return /(?:^|_)(spine_0[45]|spine0[45]|spine_3|spine3|spine4)$/.test(base);
}

function isSecondaryLimbAlias(rawName: string): boolean {
  const lower = stripNamespace(rawName).toLowerCase();
  const base = lower.replace(/_(?:[fm]_(?:med|lrg|sml)|sk)_.*$/, "").replace(/_\d+_\d+$/, "").replace(/_\d+$/, "");
  return /(?:^|[_.:])(?:[lr][_.:])?(elbow|wrist|knee|ankle|hip)(?:[_.:][lr])?$/.test(base);
}

function mirrorBoneName(name: string): string {
  if (name.includes("Left")) return name.replace("Left", "Right");
  if (name.includes("Right")) return name.replace("Right", "Left");
  return name;
}

function mirrorQuat(q: THREE.Quaternion): THREE.Quaternion {
  return new THREE.Quaternion(q.x, -q.y, -q.z, q.w).normalize();
}

function mirrorVec(v: THREE.Vector3): THREE.Vector3 {
  return new THREE.Vector3(-v.x, v.y, v.z);
}

function snapToMajorAxis(v: THREE.Vector3): THREE.Vector3 {
  const ax = Math.abs(v.x);
  const ay = Math.abs(v.y);
  const az = Math.abs(v.z);
  if (ax >= ay && ax >= az) return new THREE.Vector3(Math.sign(v.x) || 1, 0, 0);
  if (ay >= ax && ay >= az) return new THREE.Vector3(0, Math.sign(v.y) || 1, 0);
  return new THREE.Vector3(0, 0, Math.sign(v.z) || 1);
}

function detectCanonicalOrientation(
  root: THREE.Object3D,
  mappedByCanonical: Map<string, THREE.Object3D>,
  autoOrient: boolean,
  yawDeg: number,
): THREE.Quaternion {
  const canonQ = new THREE.Quaternion();
  if (autoOrient) {
    const hips = mappedByCanonical.get("mixamorigHips");
    const head =
      mappedByCanonical.get("mixamorigHead") ?? mappedByCanonical.get("mixamorigSpine2");
    const armL =
      mappedByCanonical.get("mixamorigLeftArm") ?? mappedByCanonical.get("mixamorigLeftUpLeg");
    const armR =
      mappedByCanonical.get("mixamorigRightArm") ?? mappedByCanonical.get("mixamorigRightUpLeg");
    if (hips && head && armL && armR) {
      const rawUp = relativePos(root, head).sub(relativePos(root, hips)).normalize();
      const rawLeft = relativePos(root, armL).sub(relativePos(root, armR)).normalize();
      const rawFwd = new THREE.Vector3().crossVectors(rawLeft, rawUp).normalize();

      const upAxis = snapToMajorAxis(rawUp);
      const fwdProj = rawFwd.clone().addScaledVector(upAxis, -rawFwd.dot(upAxis));
      const fwdAxis =
        fwdProj.lengthSq() > 1e-4 ? snapToMajorAxis(fwdProj) : new THREE.Vector3(0, 0, 1);
      const leftAxis = new THREE.Vector3().crossVectors(upAxis, fwdAxis).normalize();

      const srcBasis = new THREE.Matrix4().makeBasis(leftAxis, upAxis, fwdAxis);
      const rotMat = srcBasis.clone().transpose();
      canonQ.setFromRotationMatrix(rotMat).normalize();
    }
  }
  if (Math.abs(yawDeg) > 1e-5) {
    const yawQ = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      THREE.MathUtils.degToRad(yawDeg),
    );
    canonQ.premultiply(yawQ).normalize();
  }
  return canonQ;
}

function ensureBunDomShims() {
  if (typeof globalThis.ProgressEvent === "undefined") {
    class ProgressEventShim extends Event {
      readonly lengthComputable: boolean;
      readonly loaded: number;
      readonly total: number;
      constructor(
        type: string,
        init?: { lengthComputable?: boolean; loaded?: number; total?: number },
      ) {
        super(type);
        this.lengthComputable = Boolean(init?.lengthComputable);
        this.loaded = init?.loaded ?? 0;
        this.total = init?.total ?? 0;
      }
    }
    Object.assign(globalThis, { ProgressEvent: ProgressEventShim });
  }
}

const stripBom = (text: string) => text.replace(/^\uFEFF/, "");

function gltfToGlbBuffer(gltfPath: string): ArrayBuffer | null {
  const raw = stripBom(readFileSync(gltfPath, "utf8"));
  const json = JSON.parse(raw) as {
    buffers?: { uri?: string; byteLength?: number }[];
    images?: { uri?: string }[];
  };
  if (Array.isArray(json.images)) {
    for (const img of json.images) {
      if (img.uri && !img.uri.startsWith("data:")) delete img.uri;
    }
  }
  const buffers = json.buffers ?? [];
  if (buffers.length !== 1 || !buffers[0]?.uri || buffers[0].uri.startsWith("data:")) {
    return null;
  }
  const binBytes = readFileSync(resolve(dirname(gltfPath), buffers[0].uri));
  delete buffers[0].uri;

  const jsonBuf = Buffer.from(JSON.stringify(json), "utf8");
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const binPad = (4 - (binBytes.length % 4)) % 4;
  const totalLen = 12 + 8 + jsonBuf.length + jsonPad + 8 + binBytes.length + binPad;

  const out = Buffer.alloc(totalLen);
  let off = 0;
  out.writeUInt32LE(0x46546c67, off);
  off += 4;
  out.writeUInt32LE(2, off);
  off += 4;
  out.writeUInt32LE(totalLen, off);
  off += 4;

  out.writeUInt32LE(jsonBuf.length + jsonPad, off);
  off += 4;
  out.writeUInt32LE(0x4e4f534a, off);
  off += 4;
  jsonBuf.copy(out, off);
  off += jsonBuf.length;
  for (let i = 0; i < jsonPad; i++) out[off++] = 0x20;

  out.writeUInt32LE(binBytes.length + binPad, off);
  off += 4;
  out.writeUInt32LE(0x004e4942, off);
  off += 4;
  binBytes.copy(out, off);

  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}

function embedGltfExternalBuffers(gltfPath: string): string {
  const raw = stripBom(readFileSync(gltfPath, "utf8"));
  const json = JSON.parse(raw) as {
    buffers?: { uri?: string; byteLength?: number }[];
    images?: { uri?: string }[];
  };
  const baseDir = dirname(gltfPath);
  if (Array.isArray(json.buffers)) {
    for (const buf of json.buffers) {
      if (buf.uri && !buf.uri.startsWith("data:")) {
        const binPath = resolve(baseDir, buf.uri);
        const bytes = readFileSync(binPath);
        buf.uri = `data:application/octet-stream;base64,${bytes.toString("base64")}`;
      }
    }
  }
  if (Array.isArray(json.images)) {
    for (const img of json.images) {
      if (img.uri && !img.uri.startsWith("data:")) {
        delete img.uri;
      }
    }
  }
  return JSON.stringify(json);
}

interface LoadedMotionSource {
  source: THREE.Object3D;
  clips: THREE.AnimationClip[];
}

async function loadMotionSource(filePath: string): Promise<LoadedMotionSource> {
  ensureBunDomShims();
  const abs = resolve(filePath);
  const ext = extname(abs).toLowerCase();

  if (ext === ".glb" || ext === ".gltf") {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    if (ext === ".glb") {
      const buf = readFileSync(abs);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      const gltf = await new Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>(
        (res, rej) => loader.parse(ab, "", res, rej),
      );
      return { source: gltf.scene, clips: gltf.animations };
    }
    const glb = gltfToGlbBuffer(abs);
    if (glb) {
      const gltf = await new Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>(
        (res, rej) => loader.parse(glb, "", res, rej),
      );
      return { source: gltf.scene, clips: gltf.animations };
    }
    const embedded = embedGltfExternalBuffers(abs);
    const gltf = await new Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>(
      (res, rej) => loader.parse(embedded, "", res, rej),
    );
    return { source: gltf.scene, clips: gltf.animations };
  }

  if (ext === ".fbx") {
    const buf = readFileSync(abs);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const fbx = new FBXLoader().parse(ab, "");
    return { source: fbx, clips: fbx.animations ?? [] };
  }

  if (ext === ".bvh") {
    const text = readFileSync(abs, "utf8");
    const parsed = new BVHLoader().parse(text);
    const root = new THREE.Group();
    root.name = "BVHRoot";
    const rootBone = parsed.skeleton.bones[0];
    if (rootBone) {
      root.add(rootBone);
      const offY = rootBone.position.y;
      if (Math.abs(offY) > 1e-4) {
        const posTrack = parsed.clip.tracks.find((tr) => tr.name.endsWith(".position"));
        if (posTrack && posTrack.values.length >= 3) {
          let sumY = 0;
          const n = Math.floor(posTrack.values.length / 3);
          for (let i = 0; i < n; i++) sumY += posTrack.values[i * 3 + 1]!;
          const meanY = sumY / n;
          if (meanY > offY * 1.45) {
            for (let i = 0; i < n; i++) {
              posTrack.values[i * 3]! -= rootBone.position.x;
              posTrack.values[i * 3 + 1]! -= rootBone.position.y;
              posTrack.values[i * 3 + 2]! -= rootBone.position.z;
            }
          }
        }
      }
    }
    return { source: root, clips: [parsed.clip] };
  }

  throw new Error(`Unsupported input extension "${ext}". Supported: .glb, .gltf, .fbx, .bvh`);
}

function collectTopBoneRoots(source: THREE.Object3D): THREE.Object3D[] {
  const roots: THREE.Object3D[] = [];
  const seen = new Set<THREE.Object3D>();
  source.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    let top: THREE.Object3D = o;
    while (top.parent && (top.parent as THREE.Bone).isBone) top = top.parent;
    if (!seen.has(top)) {
      seen.add(top);
      roots.push(top);
    }
  });
  return roots;
}

function collectSubtreeBones(root: THREE.Object3D): THREE.Object3D[] {
  const bones: THREE.Object3D[] = [];
  const seen = new Set<THREE.Object3D>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone && !seen.has(o)) {
      seen.add(o);
      bones.push(o);
    }
  });
  if (bones.length > 0) return bones;
  root.traverse((o) => {
    if (o !== root && o.name && !seen.has(o)) {
      seen.add(o);
      bones.push(o);
    }
  });
  return bones;
}

function mapBoneList(candidates: THREE.Object3D[]): {
  mapped: Map<string, THREE.Object3D>;
  unmapped: string[];
} {
  const mapped = new Map<string, THREE.Object3D>();
  const unmapped: string[] = [];
  let rootFallback: THREE.Object3D | null = null;

  for (const bone of candidates) {
    const canon = mapBoneNameToCanonical(bone.name);
    if (canon) {
      const prev = mapped.get(canon);
      if (!prev) {
        mapped.set(canon, bone);
      } else if (canon === "mixamorigSpine2" && isHigherChestSpine(bone.name)) {
        mapped.set(canon, bone);
      } else if (isSecondaryLimbAlias(prev.name) && !isSecondaryLimbAlias(bone.name)) {
        mapped.set(canon, bone);
      }
    } else {
      if (!rootFallback && isRootHipsFallbackName(bone.name)) {
        rootFallback = bone;
      }
      if (bone.name) unmapped.push(bone.name);
    }
  }

  if (!mapped.has("mixamorigHips") && rootFallback) {
    mapped.set("mixamorigHips", rootFallback);
    const idx = unmapped.indexOf(rootFallback.name);
    if (idx >= 0) unmapped.splice(idx, 1);
  }

  return { mapped, unmapped };
}

function mapSourceBones(
  source: THREE.Object3D,
  rigRootName?: string,
): {
  mapped: Map<string, THREE.Object3D>;
  unmapped: string[];
  selectedRig: string | null;
  rigSummaries: string[];
} {
  if (rigRootName) {
    const target = source.getObjectByName(rigRootName);
    if (!target) {
      throw new Error(`--rig-root "${rigRootName}" not found in scene`);
    }
    const res = mapBoneList(collectSubtreeBones(target));
    return { ...res, selectedRig: target.name, rigSummaries: [target.name] };
  }

  const roots = collectTopBoneRoots(source);
  if (roots.length > 1) {
    const evaluated = roots.map((r) => {
      const res = mapBoneList(collectSubtreeBones(r));
      const core = [...res.mapped.keys()].filter(
        (k) => !/^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]$/.test(k),
      ).length;
      return { root: r, ...res, core };
    });
    evaluated.sort((a, b) => b.core - a.core || b.mapped.size - a.mapped.size);
    const best = evaluated[0]!;
    return {
      mapped: best.mapped,
      unmapped: best.unmapped,
      selectedRig: best.root.name || "(unnamed)",
      rigSummaries: evaluated.map(
        (e) => `${e.root.name || "(unnamed)"} (${e.mapped.size}/52, ${e.core} core)`,
      ),
    };
  }

  const res = mapBoneList(collectSubtreeBones(source));
  return {
    ...res,
    selectedRig: roots[0]?.name ?? null,
    rigSummaries: roots.length === 1 ? [roots[0]!.name || "(unnamed)"] : [],
  };
}

function selectClip(clips: THREE.AnimationClip[], selector?: string): THREE.AnimationClip {
  if (clips.length === 0) throw new Error("Input file contains 0 animation clips");
  if (!selector) return clips[0]!;
  if (/^\d+$/.test(selector)) {
    const idx = Number(selector);
    if (idx < 0 || idx >= clips.length) {
      throw new Error(`Clip index ${idx} out of range (0..${clips.length - 1})`);
    }
    return clips[idx]!;
  }
  const exact = clips.find((c) => c.name === selector);
  if (exact) return exact;
  const lower = selector.toLowerCase();
  const sub = clips.find((c) => c.name.toLowerCase().includes(lower));
  if (sub) return sub;
  throw new Error(
    `Clip "${selector}" not found. Available clips: ${clips.map((c, i) => `[${i}] ${c.name}`).join(", ")}`,
  );
}

function chainLength(root: THREE.Object3D, bones: THREE.Object3D[]): number {
  let total = 0;
  for (let i = 1; i < bones.length; i++) {
    total += relativePos(root, bones[i - 1]!).distanceTo(relativePos(root, bones[i]!));
  }
  return total;
}

function encodeInt16Base64(arr: Int16Array): string {
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
}

function quantizeQuat(v: number): number {
  return Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
}

function quantizeHips(v: number): number {
  return Math.max(-32767, Math.min(32767, Math.round(v * 10000)));
}

function slugToExportName(slug: string): string {
  return `${slug.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").toUpperCase()}_DATA`;
}

function formatPackedTs(
  exportName: string,
  payload: {
    fps: number;
    frames: number;
    duration: number;
    bones: readonly string[];
    alignDirs: Record<string, readonly [number, number, number]>;
    quatsB64: string;
    hipsB64: string;
  },
): string {
  const alignJson = JSON.stringify(payload.alignDirs, null, 2)
    .split("\n")
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join("\n");
  return `import type { PackedDanceData } from "../types";

export const ${exportName}: PackedDanceData = {
  fps: ${payload.fps},
  frames: ${payload.frames},
  duration: ${payload.duration},
  bones: ${JSON.stringify(payload.bones)},
  alignDirs: ${alignJson},
  quatsB64: "${payload.quatsB64}",
  hipsB64: "${payload.hipsB64}",
} as const;
`;
}

interface PoseJsonKeyframe {
  t: number;
  hips?: [number, number, number];
  bones?: Record<string, [number, number, number] | [number, number, number, number]>;
}

interface PoseJsonFile {
  fps?: number;
  duration: number;
  loop?: boolean;
  interp?: "smooth" | "linear";
  alignDirs?: Record<string, [number, number, number]>;
  keyframes: PoseJsonKeyframe[];
}

function parsePoseRotation(
  rot: [number, number, number] | [number, number, number, number],
): THREE.Quaternion {
  if (rot.length === 4) {
    return new THREE.Quaternion(rot[0], rot[1], rot[2], rot[3]).normalize();
  }
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(rot[0]),
    THREE.MathUtils.degToRad(rot[1]),
    THREE.MathUtils.degToRad(rot[2]),
    "XYZ",
  );
  return new THREE.Quaternion().setFromEuler(euler).normalize();
}

function packFromPoseJson(args: CliArgs) {
  const abs = resolve(args.poseJsonFile!);
  const spec = JSON.parse(stripBom(readFileSync(abs, "utf8"))) as PoseJsonFile;
  if (!Array.isArray(spec.keyframes) || spec.keyframes.length === 0) {
    throw new Error("Pose JSON must contain a non-empty keyframes array");
  }
  const fps = args.fps || spec.fps || 30;
  const duration = spec.duration;
  const frames = Math.max(2, Math.round(duration * fps) + 1);
  const interp = spec.interp ?? "smooth";

  const sorted = [...spec.keyframes].sort((a, b) => a.t - b.t);
  if (spec.loop !== false && sorted[sorted.length - 1]!.t < duration - 1e-4) {
    sorted.push({ ...sorted[0]!, t: duration });
  }

  const normalizedKeys = sorted.map((kf) => {
    const bones = new Map<string, THREE.Quaternion>();
    for (const [rawKey, rot] of Object.entries(kf.bones ?? {})) {
      const canon = mapBoneNameToCanonical(rawKey);
      if (!canon) throw new Error(`Unknown bone "${rawKey}" in pose JSON`);
      bones.set(canon, parsePoseRotation(rot));
    }
    const hips = kf.hips
      ? new THREE.Vector3(kf.hips[0], kf.hips[1], kf.hips[2])
      : new THREE.Vector3(0, 1.0, 0);
    return { t: kf.t, hips, bones };
  });

  const boneCount = CANONICAL_BONES.length;
  const quats = new Int16Array(frames * boneCount * 4);
  const hips = new Int16Array(frames * 3);
  const prevQuats = CANONICAL_BONES.map(() => new THREE.Quaternion());
  const hasPrev = CANONICAL_BONES.map(() => false);
  const ident = new THREE.Quaternion();

  const sampleAt = (t: number) => {
    if (t <= normalizedKeys[0]!.t) {
      return { k0: normalizedKeys[0]!, k1: normalizedKeys[0]!, u: 0 };
    }
    for (let i = 0; i < normalizedKeys.length - 1; i++) {
      const k0 = normalizedKeys[i]!;
      const k1 = normalizedKeys[i + 1]!;
      if (t <= k1.t) {
        const span = Math.max(1e-6, k1.t - k0.t);
        const rawU = THREE.MathUtils.clamp((t - k0.t) / span, 0, 1);
        const u = interp === "smooth" ? rawU * rawU * (3 - 2 * rawU) : rawU;
        return { k0, k1, u };
      }
    }
    const last = normalizedKeys[normalizedKeys.length - 1]!;
    return { k0: last, k1: last, u: 0 };
  };

  for (let f = 0; f < frames; f++) {
    const t = Math.min(duration, f / fps);
    const { k0, k1, u } = sampleAt(t);

    const h = k0.hips.clone().lerp(k1.hips, u);
    const hOut = args.mirror ? mirrorVec(h) : h;
    hips[f * 3] = quantizeHips(hOut.x);
    hips[f * 3 + 1] = quantizeHips(hOut.y);
    hips[f * 3 + 2] = quantizeHips(hOut.z);

    for (let b = 0; b < boneCount; b++) {
      const targetName = CANONICAL_BONES[b]!;
      const lookupName = args.mirror ? mirrorBoneName(targetName) : targetName;
      const q0 = resolveNearestAncestorBone(lookupName, k0.bones)?.value ?? ident;
      const q1 = resolveNearestAncestorBone(lookupName, k1.bones)?.value ?? ident;
      const q = q0.clone().slerp(q1, u).normalize();
      const qOut = args.mirror ? mirrorQuat(q) : q;
      if (hasPrev[b] && prevQuats[b]!.dot(qOut) < 0) {
        qOut.set(-qOut.x, -qOut.y, -qOut.z, -qOut.w);
      }
      prevQuats[b]!.copy(qOut);
      hasPrev[b] = true;
      const off = (f * boneCount + b) * 4;
      quats[off] = quantizeQuat(qOut.x);
      quats[off + 1] = quantizeQuat(qOut.y);
      quats[off + 2] = quantizeQuat(qOut.z);
      quats[off + 3] = quantizeQuat(qOut.w);
    }
  }

  const alignDirs: Record<string, readonly [number, number, number]> = {};
  for (const [k, dir] of Object.entries(spec.alignDirs ?? {})) {
    const canon = mapBoneNameToCanonical(k) ?? k;
    const dstKey = args.mirror ? mirrorBoneName(canon) : canon;
    const v = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    const outV = args.mirror ? mirrorVec(v) : v;
    alignDirs[dstKey] = [
      Number(outV.x.toFixed(6)),
      Number(outV.y.toFixed(6)),
      Number(outV.z.toFixed(6)),
    ];
  }

  const exportName = args.exportName ?? slugToExportName(args.id ?? "custom-dance");
  const outPath = resolve(args.outFile!);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(
    outPath,
    formatPackedTs(exportName, {
      fps,
      frames,
      duration,
      bones: CANONICAL_BONES,
      alignDirs,
      quatsB64: encodeInt16Base64(quats),
      hipsB64: encodeInt16Base64(hips),
    }),
    "utf8",
  );
  console.log(
    `Packed pose JSON -> ${outPath} (${exportName}: ${frames} frames @ ${fps}fps, ${duration.toFixed(3)}s, mirror=${args.mirror})`,
  );
}

function snapshotTransforms(root: THREE.Object3D) {
  const saved: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][] = [];
  root.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  return () => {
    for (const [o, p, q, s] of saved) {
      o.position.copy(p);
      o.quaternion.copy(q);
      o.scale.copy(s);
    }
    root.updateMatrixWorld(true);
  };
}

function detectAnimCanonicalOrientation(
  root: THREE.Object3D,
  mappedByCanonical: Map<string, THREE.Object3D>,
  mixer: THREE.AnimationMixer,
  start: number,
  end: number,
  autoOrient: boolean,
  yawDeg: number,
): THREE.Quaternion {
  const canonQ = new THREE.Quaternion();
  if (autoOrient) {
    const hips = mappedByCanonical.get("mixamorigHips");
    const head =
      mappedByCanonical.get("mixamorigHead") ?? mappedByCanonical.get("mixamorigSpine2");
    const armL =
      mappedByCanonical.get("mixamorigLeftArm") ?? mappedByCanonical.get("mixamorigLeftUpLeg");
    const armR =
      mappedByCanonical.get("mixamorigRightArm") ?? mappedByCanonical.get("mixamorigRightUpLeg");
    if (hips && head && armL && armR) {
      const upSum = new THREE.Vector3();
      const samples = 5;
      for (let k = 0; k < samples; k++) {
        const ts = start + ((end - start) * 0.85 * k) / Math.max(1, samples - 1);
        mixer.setTime(ts);
        root.updateMatrixWorld(true);
        upSum.add(relativePos(root, head).sub(relativePos(root, hips)).normalize());
      }
      mixer.setTime(start);
      root.updateMatrixWorld(true);
      const rawUp =
        upSum.lengthSq() > 1e-4
          ? upSum.normalize()
          : relativePos(root, head).sub(relativePos(root, hips)).normalize();
      const rawLeft = relativePos(root, armL).sub(relativePos(root, armR)).normalize();
      const rawFwd = new THREE.Vector3().crossVectors(rawLeft, rawUp).normalize();

      const upAxis = snapToMajorAxis(rawUp);
      const fwdProj = rawFwd.clone().addScaledVector(upAxis, -rawFwd.dot(upAxis));
      const fwdAxis =
        fwdProj.lengthSq() > 1e-4 ? snapToMajorAxis(fwdProj) : new THREE.Vector3(0, 0, 1);
      const leftAxis = new THREE.Vector3().crossVectors(upAxis, fwdAxis).normalize();

      const srcBasis = new THREE.Matrix4().makeBasis(leftAxis, upAxis, fwdAxis);
      const rotMat = srcBasis.clone().transpose();
      canonQ.setFromRotationMatrix(rotMat).normalize();
    }
  }
  if (Math.abs(yawDeg) > 1e-5) {
    const yawQ = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      THREE.MathUtils.degToRad(yawDeg),
    );
    canonQ.premultiply(yawQ).normalize();
  }
  return canonQ;
}

async function packFrom3DFile(args: CliArgs) {
  const { source, clips } = await loadMotionSource(args.inFile!);
  const restoreRaw = snapshotTransforms(source);
  resetToBindPose(source);
  source.updateMatrixWorld(true);

  const { mapped, unmapped, selectedRig, rigSummaries } = mapSourceBones(source, args.rigRoot);
  const coreMatched = [...mapped.keys()].filter(
    (k) => !/^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]$/.test(k),
  ).length;

  if (args.list) {
    console.log(`Source: ${resolve(args.inFile!)}`);
    console.log(`Clips (${clips.length}):`);
    clips.forEach((c, i) => {
      console.log(
        `  [${i}] "${c.name}" — ${c.duration.toFixed(3)}s (${c.tracks.length} tracks)`,
      );
    });
    if (rigSummaries.length > 1) {
      console.log(`Detected rigs (${rigSummaries.length}): ${rigSummaries.join(" | ")}`);
      console.log(`Selected rig: ${selectedRig}`);
    }
    console.log(`Bones mapped: ${mapped.size}/52 (${coreMatched} core)`);
    console.log(`Mapped list: ${[...mapped.keys()].join(", ")}`);
    if (unmapped.length > 0) {
      console.log(`Unmapped sample (${unmapped.length} total): ${unmapped.slice(0, 20).join(", ")}`);
    }
    return;
  }

  if (!args.outFile) throw new Error("--out <path> is required when not using --list");
  if (!mapped.has("mixamorigHips")) {
    throw new Error(
      `Could not map hips bone on ${args.inFile}. Unmapped bones: ${unmapped.slice(0, 25).join(", ")}`,
    );
  }
  if (coreMatched < 12) {
    throw new Error(
      `Only ${coreMatched} core bones mapped (${mapped.size}/52 total). Run with --list to inspect bone names.`,
    );
  }

  const clip = selectClip(clips, args.clip);
  const start = Math.max(0, args.start ?? 0);
  const end = Math.min(clip.duration, args.end ?? clip.duration);
  const duration = Math.max(1 / args.fps, end - start);
  const fps = args.fps;
  const frames = Math.max(2, Math.round(duration * fps) + 1);

  const canonBindQ = detectCanonicalOrientation(source, mapped, args.autoOrient, 0);
  const bindPos = (bone: THREE.Object3D) => relativePos(source, bone).applyQuaternion(canonBindQ);
  const bindQuat = (bone: THREE.Object3D) => relativeQuat(source, bone).premultiply(canonBindQ);

  const srcRestInverse = new Map<string, THREE.Quaternion>();
  for (const [canon, bone] of mapped.entries()) {
    srcRestInverse.set(canon, bindQuat(bone).invert());
  }

  const alignDirs: Record<string, readonly [number, number, number]> = {};
  for (const [parentCanon, childCanon] of Object.entries(ALIGN_CHILD_PREF)) {
    const pBone = mapped.get(parentCanon);
    const cBone = mapped.get(childCanon);
    if (!pBone || !cBone) continue;
    const dir = bindPos(cBone).sub(bindPos(pBone));
    if (dir.lengthSq() < 1e-8) continue;
    dir.normalize();
    const outDir = args.mirror ? mirrorVec(dir) : dir;
    const outKey = args.mirror ? mirrorBoneName(parentCanon) : parentCanon;
    alignDirs[outKey] = [
      Number(outDir.x.toFixed(6)),
      Number(outDir.y.toFixed(6)),
      Number(outDir.z.toFixed(6)),
    ];
  }

  const srcHips = mapped.get("mixamorigHips")!;
  const restHipsPos = bindPos(srcHips);
  const toeL = mapped.get("mixamorigLeftToeBase");
  const toeR = mapped.get("mixamorigRightToeBase");
  const footL = mapped.get("mixamorigLeftFoot");
  const footR = mapped.get("mixamorigRightFoot");
  let bindFloorY = 0;
  let bindFootOffset = 0;
  if (toeL && toeR) {
    bindFloorY = Math.min(bindPos(toeL).y, bindPos(toeR).y);
    if (footL && footR) {
      bindFootOffset = Math.max(0, Math.min(bindPos(footL).y, bindPos(footR).y) - bindFloorY);
    }
  } else if (footL && footR) {
    const rawFootY = Math.min(bindPos(footL).y, bindPos(footR).y);
    const rawHeight = Math.max(1e-4, restHipsPos.y - rawFootY);
    bindFootOffset = 0.09 * rawHeight;
    bindFloorY = rawFootY - bindFootOffset;
  }
  const srcHipsRestY = Math.max(1e-4, restHipsPos.y - bindFloorY);

  let srcLeg = 0;
  for (const chain of LEG_CHAINS) {
    const objs = chain.map((n) => mapped.get(n));
    if (objs.every(Boolean)) {
      srcLeg += chainLength(source, objs as THREE.Object3D[]);
    }
  }
  if (srcLeg < 1e-4) srcLeg = srcHipsRestY * 1.9;

  restoreRaw();

  const mixer = new THREE.AnimationMixer(source);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  const canonAnimBaseQ = detectAnimCanonicalOrientation(
    source,
    mapped,
    mixer,
    start,
    end,
    args.autoOrient,
    0,
  );
  action.reset();
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  mixer.setTime(0);
  const canonAnimQ = canonAnimBaseQ.clone();
  if (Math.abs(args.yawDeg) > 1e-5) {
    const yawQ = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      THREE.MathUtils.degToRad(args.yawDeg),
    );
    canonAnimQ.premultiply(yawQ).normalize();
  }
  const animPos = (bone: THREE.Object3D) => relativePos(source, bone).applyQuaternion(canonAnimQ);

  const boneCount = CANONICAL_BONES.length;
  const quats = new Int16Array(frames * boneCount * 4);
  const hipsRawPos: THREE.Vector3[] = [];
  const prevQuats = CANONICAL_BONES.map(() => new THREE.Quaternion());
  const hasPrev = CANONICAL_BONES.map(() => false);
  const qNow = new THREE.Quaternion();
  const qDelta = new THREE.Quaternion();
  let minAnimToeY = Infinity;
  let minAnimFootY = Infinity;

  for (let f = 0; f < frames; f++) {
    const t = Math.min(end, start + f / fps);
    mixer.setTime(t);
    source.updateMatrixWorld(true);

    hipsRawPos.push(animPos(srcHips));
    if (toeL && toeR) {
      minAnimToeY = Math.min(minAnimToeY, animPos(toeL).y, animPos(toeR).y);
    }
    if (footL && footR) {
      minAnimFootY = Math.min(minAnimFootY, animPos(footL).y, animPos(footR).y);
    }

    for (let b = 0; b < boneCount; b++) {
      const targetName = CANONICAL_BONES[b]!;
      const srcName = args.mirror ? mirrorBoneName(targetName) : targetName;
      const resolved = resolveNearestAncestorBone(srcName, mapped);
      if (resolved) {
        qNow.copy(relativeQuat(source, resolved.value)).premultiply(canonAnimQ);
        qDelta.copy(qNow).multiply(srcRestInverse.get(resolved.name)!).normalize();
        if (args.mirror) {
          qDelta.copy(mirrorQuat(qDelta));
        }
      } else {
        qDelta.identity();
      }
      if (hasPrev[b] && prevQuats[b]!.dot(qDelta) < 0) {
        qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
      }
      prevQuats[b]!.copy(qDelta);
      hasPrev[b] = true;
      const off = (f * boneCount + b) * 4;
      quats[off] = quantizeQuat(qDelta.x);
      quats[off + 1] = quantizeQuat(qDelta.y);
      quats[off + 2] = quantizeQuat(qDelta.z);
      quats[off + 3] = quantizeQuat(qDelta.w);
    }
  }

  mixer.stopAllAction();
  mixer.uncacheRoot(source);

  const meanAnimHipsY =
    hipsRawPos.reduce((s, p) => s + p.y, 0) / Math.max(1, hipsRawPos.length);
  const sameFrame =
    canonBindQ.angleTo(canonAnimBaseQ) < 0.05 &&
    Math.abs(meanAnimHipsY - restHipsPos.y) < 0.35 * srcHipsRestY;
  let floorY = bindFloorY;
  if (!sameFrame) {
    if (Number.isFinite(minAnimToeY)) {
      floorY = minAnimToeY - 0.015 * srcHipsRestY;
    } else if (Number.isFinite(minAnimFootY)) {
      floorY = minAnimFootY - (bindFootOffset > 0 ? bindFootOffset : 0.09 * srcHipsRestY);
    } else {
      floorY = meanAnimHipsY - srcHipsRestY;
    }
  }

  let originX = restHipsPos.x;
  let originZ = restHipsPos.z;
  if (args.xzMode === "zero-start" && hipsRawPos.length > 0) {
    originX = hipsRawPos[0]!.x;
    originZ = hipsRawPos[0]!.z;
  } else if (args.xzMode === "center" && hipsRawPos.length > 0) {
    originX = hipsRawPos.reduce((s, p) => s + p.x, 0) / hipsRawPos.length;
    originZ = hipsRawPos.reduce((s, p) => s + p.z, 0) / hipsRawPos.length;
  }

  const hips = new Int16Array(frames * 3);
  for (let f = 0; f < frames; f++) {
    const p = hipsRawPos[f]!;
    const dx = ((p.x - originX) / srcLeg) * (args.mirror ? -1 : 1);
    const dy = (p.y - floorY) / srcHipsRestY;
    const dz = (p.z - originZ) / srcLeg;
    hips[f * 3] = quantizeHips(dx);
    hips[f * 3 + 1] = quantizeHips(dy);
    hips[f * 3 + 2] = quantizeHips(dz);
  }

  const exportName = args.exportName ?? slugToExportName(args.id ?? clip.name ?? "dance");
  const outPath = resolve(args.outFile);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(
    outPath,
    formatPackedTs(exportName, {
      fps,
      frames,
      duration,
      bones: CANONICAL_BONES,
      alignDirs,
      quatsB64: encodeInt16Base64(quats),
      hipsB64: encodeInt16Base64(hips),
    }),
    "utf8",
  );
  console.log(
    `Packed "${clip.name}" -> ${outPath} (${exportName}: ${frames} frames @ ${fps}fps, ${duration.toFixed(3)}s, mapped ${mapped.size}/52 bones [${coreMatched} core], mirror=${args.mirror})`,
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.inFile && !args.poseJsonFile)) {
    console.log(HELP_TEXT);
    return;
  }
  if (args.poseJsonFile) {
    if (!args.outFile) throw new Error("--out <path> is required with --from-pose-json");
    packFromPoseJson(args);
    return;
  }
  await packFrom3DFile(args);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
