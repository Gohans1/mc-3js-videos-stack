import {
  castPerson,
  motionLibrary,
  releaseMotionLibraries,
  type Performer,
} from "real-actor/perform";
import {
  MIXAMO_TO_MIXAMO,
  motionFor,
  RIGIFY_TO_MIXAMO,
  UE_TO_MIXAMO,
  type MotionLibrary,
} from "real-actor/person";
import { CORE, posedSkin, skinProxy } from "real-actor/skin-proxy";
import * as THREE from "three";

export const FPS = 30;
export const DEG = 180 / Math.PI;

const FILES: Record<string, string> = {
  ual1: "motion/ual1/AnimationLibrary_Godot_Standard.gltf",
  ual2: "motion/ual2/UAL2_Standard.glb",
};
const BONE_MAPS = { ue: UE_TO_MIXAMO, rigify: RIGIFY_TO_MIXAMO, mixamo: MIXAMO_TO_MIXAMO };

export const SIDES = ["Left", "Right"] as const;
export type Side = (typeof SIDES)[number];
export type Part = "all" | "head" | "trunk" | "LeftHand" | "RightHand";

export async function loadBody(who = "cast/Male_Adult_08.glb") {
  const person: Performer = await castPerson(who);
  person.updateMatrixWorld(true);
  const node = (name: string) => {
    const bone = person.getObjectByName(`mixamorig${name}`);
    if (!bone) throw new Error(`${who} has no bone mixamorig${name}`);
    return bone;
  };
  const at = (name: string) => node(name).getWorldPosition(new THREE.Vector3());
  const quat = (name: string) => node(name).getWorldQuaternion(new THREE.Quaternion());
  const restInverse = new Map<string, THREE.Quaternion>();
  for (const name of ["Hips", "Spine2", "Head"]) restInverse.set(name, quat(name).invert());
  const turn = (name: string) => quat(name).multiply(restInverse.get(name)!);

  const proxy = skinProxy(person);
  if (!proxy) throw new Error(`${who} has no skinned mesh`);
  const skin = new Float32Array(proxy.count * 3);
  const world = new THREE.Matrix4();
  const parts: Record<Part, number[]> = { all: [], head: [], trunk: [], LeftHand: [], RightHand: [] };
  for (let n = 0; n < proxy.count; n++) {
    parts.all.push(n);
    let lead = 0;
    for (let k = 1; k < 4; k++) if (proxy.weight[n * 4 + k]! > proxy.weight[n * 4 + lead]!) lead = k;
    const bone = proxy.bones[proxy.index[n * 4 + lead]!]!.name;
    const hand = /^mixamorig(Left|Right)(?:ForeArm|Hand)/.exec(bone);
    if (hand) parts[`${hand[1] as Side}Hand`].push(n);
    else if (proxy.trunk[n]) parts.trunk.push(n);
    else if (proxy.part[n] === CORE && bone !== "mixamorigNeck") parts.head.push(n);
  }
  const pose = () => {
    person.updateMatrixWorld(true);
    posedSkin(proxy, world, skin);
  };
  const low = (part: Part) => parts[part].reduce((y, n) => Math.min(y, skin[n * 3 + 1]!), Infinity);

  pose();
  const headSpace = new THREE.Matrix4();
  const intoHead = (p: THREE.Vector3) =>
    p.applyMatrix4(headSpace.copy(node("Head").matrixWorld).invert()).multiplyScalar(headScale);
  const headScale = node("Head").getWorldScale(new THREE.Vector3()).y;
  const headBox = new THREE.Box3().setFromPoints(
    parts.head.map((n) => intoHead(new THREE.Vector3().fromArray(skin, n * 3))),
  );
  const crown = parts.head.reduce((y, n) => Math.max(y, skin[n * 3 + 1]!), 0) - at("Head").y;
  const palm = (side: Side) => at(`${side}HandMiddle1`);

  return {
    person,
    node,
    at,
    quat,
    turn,
    pose,
    low,
    bounds: () => new THREE.Box3().setFromArray(skin),
    palm,
    crown,
    standing: at("Hips").y,
    toHead: (p: THREE.Vector3) => headBox.distanceToPoint(intoHead(p.clone())),
  };
}

export type Body = Awaited<ReturnType<typeof loadBody>>;

export async function loadClip(body: Body, ref: string) {
  const slash = ref.indexOf("/");
  const lib = ref.slice(0, slash);
  const name = ref.slice(slash + 1);
  const file = lib === "mixamo" ? `motion/mixamo/${name}.fbx` : FILES[lib];
  if (!file) throw new Error(`${ref}: no library ${lib}; there are mixamo, ual1 and ual2`);
  const library: MotionLibrary = await motionLibrary(file);
  if (lib === "mixamo") releaseMotionLibraries();
  const clip = lib === "mixamo" ? library.clips[0] : library.clips.find((c) => c.name === name);
  if (!clip) throw new Error(`${ref}: not in ${file}`);

  const mixer = new THREE.AnimationMixer(body.person);
  const own = motionFor(body.person, clip, library.source, library.rig, FPS);
  const action = mixer.clipAction(own);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  return {
    library,
    clip,
    bones: BONE_MAPS[library.rig],
    duration: clip.duration,
    frames: Math.max(1, Math.round(clip.duration * FPS)) + 1,
    show(frame: number) {
      mixer.setTime(Math.min(clip.duration, frame / FPS));
      body.pose();
    },
    leave() {
      mixer.stopAllAction();
      mixer.uncacheRoot(body.person);
    },
  };
}
