import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { type BoneNames, retargetClip } from "./retarget";

const side = (ue: string, mixamo: string): BoneNames => ({
  [`${ue}_l`]: `mixamorigLeft${mixamo}`,
  [`${ue}_r`]: `mixamorigRight${mixamo}`,
});
const fingers = (ue: string, mixamo: string) =>
  [1, 2, 3].reduce<BoneNames>(
    (all, i) => ({ ...all, ...side(`${ue}_0${i}`, `Hand${mixamo}${i}`) }),
    {},
  );

export const UE_TO_MIXAMO: BoneNames = {
  pelvis: "mixamorigHips",
  spine_01: "mixamorigSpine",
  spine_02: "mixamorigSpine1",
  spine_03: "mixamorigSpine2",
  neck_01: "mixamorigNeck",
  Head: "mixamorigHead",
  ...side("thigh", "UpLeg"),
  ...side("calf", "Leg"),
  ...side("foot", "Foot"),
  ...side("ball", "ToeBase"),
  ...side("upperarm", "Arm"),
  ...side("lowerarm", "ForeArm"),
  ...side("hand", "Hand"),
  ...fingers("middle", "Middle"),
  ...fingers("index", "Index"),
  ...fingers("ring", "Ring"),
  ...fingers("pinky", "Pinky"),
  ...fingers("thumb", "Thumb"),
};

const rigifySide = (rigify: string, mixamo: string): BoneNames => ({
  [`DEF-${rigify}L`]: `mixamorigLeft${mixamo}`,
  [`DEF-${rigify}R`]: `mixamorigRight${mixamo}`,
});
const rigifyFingers = (rigify: string, mixamo: string) =>
  [1, 2, 3].reduce<BoneNames>(
    (all, i) => ({ ...all, ...rigifySide(`${rigify}0${i}`, `Hand${mixamo}${i}`) }),
    {},
  );

export const RIGIFY_TO_MIXAMO: BoneNames = {
  "DEF-hips": "mixamorigHips",
  "DEF-spine001": "mixamorigSpine",
  "DEF-spine002": "mixamorigSpine1",
  "DEF-spine003": "mixamorigSpine2",
  "DEF-neck": "mixamorigNeck",
  "DEF-head": "mixamorigHead",
  ...rigifySide("thigh", "UpLeg"),
  ...rigifySide("shin", "Leg"),
  ...rigifySide("foot", "Foot"),
  ...rigifySide("toe", "ToeBase"),
  ...rigifySide("upper_arm", "Arm"),
  ...rigifySide("forearm", "ForeArm"),
  ...rigifySide("hand", "Hand"),
  ...rigifyFingers("f_middle", "Middle"),
  ...rigifyFingers("f_index", "Index"),
  ...rigifyFingers("f_ring", "Ring"),
  ...rigifyFingers("f_pinky", "Pinky"),
  ...rigifyFingers("thumb", "Thumb"),
};

export const MIXAMO_TO_MIXAMO: BoneNames = Object.fromEntries(
  Object.values(UE_TO_MIXAMO).map((name) => [name, name]),
);

export type MotionRig = "ue" | "rigify" | "mixamo";

const RIGS: Record<
  MotionRig,
  { names: BoneNames; hips: string; legs: [string, string, string][] }
> = {
  ue: {
    names: UE_TO_MIXAMO,
    hips: "pelvis",
    legs: [
      ["thigh_l", "calf_l", "foot_l"],
      ["thigh_r", "calf_r", "foot_r"],
    ],
  },
  rigify: {
    names: RIGIFY_TO_MIXAMO,
    hips: "DEF-hips",
    legs: [
      ["DEF-thighL", "DEF-shinL", "DEF-footL"],
      ["DEF-thighR", "DEF-shinR", "DEF-footR"],
    ],
  },
  mixamo: {
    names: MIXAMO_TO_MIXAMO,
    hips: "mixamorigHips",
    legs: [
      ["mixamorigLeftUpLeg", "mixamorigLeftLeg", "mixamorigLeftFoot"],
      ["mixamorigRightUpLeg", "mixamorigRightLeg", "mixamorigRightFoot"],
    ],
  },
};

export function motionRigOf(source: THREE.Object3D): MotionRig {
  const rig = (Object.keys(RIGS) as MotionRig[]).find((r) => source.getObjectByName(RIGS[r].hips));
  if (!rig)
    throw new Error(
      `no hips bone of a known rig (${Object.values(RIGS)
        .map((r) => r.hips)
        .join(", ")})`,
    );
  return rig;
}

export function motionFor(
  person: THREE.Object3D,
  clip: THREE.AnimationClip,
  source: THREE.Object3D,
  rig: MotionRig = motionRigOf(source),
  fps = 30,
): THREE.AnimationClip {
  const { names, hips, legs } = RIGS[rig];
  return retargetClip(clip, source, person, names, { fps, hips, legs });
}

const CUTOUT = new Set(["Hair", "Eyebrows", "Eyelashes", "Eyes"]);
const FACE_PARTS = new Set([...CUTOUT, "Teeth", "Tongue"]);

export interface PersonLook {
  mannequin?: boolean;
  mannequinColor?: THREE.ColorRepresentation;
}

export function dressPerson(person: THREE.Object3D, look: PersonLook = {}): THREE.Object3D {
  const clay = look.mannequin
    ? new THREE.MeshPhysicalMaterial({
        name: "mannequin",
        color: look.mannequinColor ?? 0xe4e0d9,
        roughness: 0.55,
        sheen: 0.3,
        sheenRoughness: 0.7,
        sheenColor: 0xffffff,
      })
    : undefined;
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    const material = o.material as THREE.MeshStandardMaterial;
    const kind = o.userData.MhObjectType;
    if (clay && FACE_PARTS.has(kind)) {
      o.visible = false;
      return;
    }
    if (clay && kind === "Basemesh") {
      o.material = clay;
      return;
    }
    material.metalness = 0;
    const layer = o.userData.layer;
    if (typeof layer === "number" && layer > 0) {
      material.polygonOffset = true;
      material.polygonOffsetFactor = -layer;
      material.polygonOffsetUnits = -layer * 4;
    }
    if (CUTOUT.has(kind) || material.transparent) {
      material.transparent = false;
      material.depthWrite = true;
      material.alphaHash = true;
    }
  });
  return person;
}

export async function loadPerson(url: string, look: PersonLook = {}): Promise<THREE.Object3D> {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  scene.name = url
    .split("/")
    .pop()!
    .replace(/\.glb$/, "");
  return dressPerson(scene, look);
}

export interface MotionLibrary {
  source: THREE.Object3D;
  clips: THREE.AnimationClip[];
  rig: MotionRig;
}

export async function loadMotions(url: string): Promise<MotionLibrary> {
  const loaded = /\.fbx$/i.test(url)
    ? await new FBXLoader().loadAsync(url).then((fbx) => ({ source: fbx, clips: fbx.animations }))
    : await new GLTFLoader()
        .setMeshoptDecoder(MeshoptDecoder)
        .loadAsync(url)
        .then((gltf) => ({ source: gltf.scene, clips: gltf.animations }));
  return { ...loaded, rig: motionRigOf(loaded.source) };
}

export function actOut(person: THREE.Object3D, library: MotionLibrary, clipName: string) {
  const clip = library.clips.find((c) => c.name === clipName);
  if (!clip)
    throw new Error(
      `no clip ${clipName}; there are ${library.clips.map((c) => c.name).join(", ")}`,
    );
  const mixer = new THREE.AnimationMixer(person);
  const action = mixer.clipAction(motionFor(person, clip, library.source, library.rig));
  action.play();
  return { mixer, action, at: (seconds: number) => mixer.setTime(seconds) };
}
