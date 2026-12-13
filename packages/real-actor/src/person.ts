import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { applyFabricWeave } from "./actor-fx";
import { applyRealisticEyes } from "./eyes";
import {
  applyRealisticHair,
  configureHairTransparency,
  type HairTransparencyMode,
} from "./hair";
import { type BoneNames, retargetClip } from "./retarget";
import { applyRealisticSkin } from "./skin";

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
  ...side("clavicle", "Shoulder"),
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
  ...rigifySide("shoulder", "Shoulder"),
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

const LIMB_BONES = new Set(
  Object.values(UE_TO_MIXAMO).filter((name) => /(?:UpLeg|Leg|Arm|Hand)/.test(name)),
);
const alignOf = (names: BoneNames) =>
  new Set(
    Object.entries(names)
      .filter(([, target]) => LIMB_BONES.has(target))
      .map(([src]) => src),
  );

const RIGS: Record<
  MotionRig,
  { names: BoneNames; hips: string; legs: [string, string, string][]; align: ReadonlySet<string> }
> = {
  ue: {
    names: UE_TO_MIXAMO,
    hips: "pelvis",
    legs: [
      ["thigh_l", "calf_l", "foot_l"],
      ["thigh_r", "calf_r", "foot_r"],
    ],
    align: alignOf(UE_TO_MIXAMO),
  },
  rigify: {
    names: RIGIFY_TO_MIXAMO,
    hips: "DEF-hips",
    legs: [
      ["DEF-thighL", "DEF-shinL", "DEF-footL"],
      ["DEF-thighR", "DEF-shinR", "DEF-footR"],
    ],
    align: alignOf(RIGIFY_TO_MIXAMO),
  },
  mixamo: {
    names: MIXAMO_TO_MIXAMO,
    hips: "mixamorigHips",
    legs: [
      ["mixamorigLeftUpLeg", "mixamorigLeftLeg", "mixamorigLeftFoot"],
      ["mixamorigRightUpLeg", "mixamorigRightLeg", "mixamorigRightFoot"],
    ],
    align: alignOf(MIXAMO_TO_MIXAMO),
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
  const { names, hips, legs, align } = RIGS[rig];
  return retargetClip(clip, source, person, names, { fps, hips, legs, align });
}

const CUTOUT = new Set(["Hair", "Eyebrows", "Eyelashes"]);
const FACE_PARTS = new Set([...CUTOUT, "Eyes", "Teeth", "Tongue"]);

export interface PersonRealismOptions {
  skin?: boolean;
  eyes?: boolean;
  hair?: boolean;
  fabric?: boolean;
}

export interface PersonLook {
  mannequin?: boolean;
  mannequinColor?: THREE.ColorRepresentation;
  hair?: THREE.ColorRepresentation;
  dye?: Record<string, THREE.ColorRepresentation>;
  cutoutMode?: HairTransparencyMode;
  realism?: boolean | PersonRealismOptions;
}

const HAIR_PARTS = new Set(["Hair", "Eyebrows"]);

function recolour(person: THREE.Object3D, look: PersonLook) {
  const dyes = Object.entries(look.dye ?? {});
  const used = new Set<string>();
  const names = new Set<string>();
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const kind = o.userData.MhObjectType;
    if (look.mannequin && (FACE_PARTS.has(kind) || kind === "Basemesh")) return;
    const material = o.material as THREE.MeshStandardMaterial;
    names.add(material.name);
    const dye = dyes.find(([word]) => material.name.includes(word));
    if (dye) {
      used.add(dye[0]);
      o.material = Object.assign(material.clone(), { map: null, color: new THREE.Color(dye[1]) });
    } else if (!look.mannequin && look.hair !== undefined && HAIR_PARTS.has(kind))
      o.material = Object.assign(material.clone(), { color: new THREE.Color(look.hair) });
  });
  const unused = dyes.map(([word]) => word).filter((word) => !used.has(word));
  if (unused.length)
    throw new Error(
      `dye ${unused.join(", ")} matches no material of ${person.name || "this person"}; it has ${[...names].join(", ")}`,
    );
}

export function dressPerson(person: THREE.Object3D, look: PersonLook = {}): THREE.Object3D {
  let fromRecipe = false;
  let hasHair = false;
  person.traverse((o) => {
    const kind = o.userData.MhObjectType;
    if (kind !== undefined) fromRecipe = true;
    if (o instanceof THREE.Mesh && kind === "Hair") hasHair = true;
  });
  if (look.hair !== undefined && look.mannequin)
    throw new Error(
      `hair cannot be used with mannequin on ${person.name || "this person"}: hair is hidden on mannequins`,
    );
  if (look.hair !== undefined && !fromRecipe && !hasHair)
    throw new Error(
      `hair cannot be used on ${person.name || "this person"}: it has no separate Hair mesh (hair is baked into the head texture)`,
    );
  const hasDye = Object.keys(look.dye ?? {}).length > 0;
  if (look.mannequin && !fromRecipe && hasDye)
    throw new Error(
      `dye cannot be used with mannequin on ${person.name || "this person"}: all meshes turn to clay; use mannequinColor instead`,
    );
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
  if (!look.mannequin || hasDye) recolour(person, look);
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    const material = o.material as THREE.MeshStandardMaterial;
    const kind = o.userData.MhObjectType;
    if (
      clay &&
      (FACE_PARTS.has(kind) ||
        (!fromRecipe && (material.transparent || material.alphaHash || material.alphaToCoverage)))
    ) {
      o.visible = false;
      return;
    }
    if (clay && (kind === "Basemesh" || !fromRecipe)) {
      o.material = clay;
      return;
    }
    material.metalness = 0;
    const isHair =
      HAIR_PARTS.has(kind) ||
      kind === "Eyelashes" ||
      (!fromRecipe &&
        (material.transparent ||
          material.alphaHash ||
          material.alphaToCoverage ||
          /opacity/i.test(material.name))) ||
      /hair|brow|lash/i.test(material.name);
    const isEye =
      !isHair &&
      (kind === "Eyes" ||
        /(?:^|[^a-z])eyes?(?:[^a-z]|$)|cornea|eyeball|iris/i.test(material.name));
    const isTeeth = kind === "Teeth" || /teeth|tooth|tongue/i.test(material.name);
    if (isEye) {
      if (material.roughness > 0.08) material.roughness = 0.08;
      if (material instanceof THREE.MeshPhysicalMaterial) {
        if (material.clearcoat < 0.9) material.clearcoat = 0.9;
        if (material.clearcoatRoughness > 0.05) material.clearcoatRoughness = 0.05;
      }
    } else if (!isTeeth) {
      const isSkin = kind === "Basemesh" || /body|skin|head|face/i.test(material.name);
      if (!material.roughnessMap) {
        const floor = isSkin ? 0.58 : isHair ? 0.62 : 0.82;
        if (material.roughness < floor) material.roughness = floor;
      }
      if (material instanceof THREE.MeshPhysicalMaterial) {
        if (material.specularIntensity > 0.35) material.specularIntensity = 0.35;
        const phys = material as THREE.MeshPhysicalMaterial & { diffuseRoughness?: number };
        if (fromRecipe && isSkin) {
          if (material.sheen < 0.18) {
            material.sheen = 0.18;
            material.sheenRoughness = 0.75;
            material.sheenColor.set(0xffd8c2);
          }
          if ((phys.diffuseRoughness ?? 0) < 0.35) phys.diffuseRoughness = 0.35;
        } else if (fromRecipe && !isHair) {
          if (material.sheen < 0.25) {
            material.sheen = 0.25;
            material.sheenRoughness = 0.85;
            if (material.sheenColor.r + material.sheenColor.g + material.sheenColor.b < 1e-4) {
              material.sheenColor.copy(material.color).lerp(new THREE.Color(0xd8d8d8), 0.5);
            }
          }
          if ((phys.diffuseRoughness ?? 0) < 0.5) phys.diffuseRoughness = 0.5;
        } else if (!isHair) {
          if ((phys.diffuseRoughness ?? 0) < 0.35) phys.diffuseRoughness = 0.35;
        }
      }
    }
    const layer = o.userData.layer;
    if (typeof layer === "number" && layer > 0) {
      material.polygonOffset = true;
      material.polygonOffsetFactor = -layer;
      material.polygonOffsetUnits = -layer * 4;
    }
    if (!isEye && (CUTOUT.has(kind) || material.transparent)) {
      configureHairTransparency(material, {
        mode: look.cutoutMode ?? "alphaToCoverage",
        alphaTest: 0.35,
      });
    } else if (isEye) {
      material.alphaHash = false;
      material.alphaToCoverage = false;
      material.alphaTest = 0;
    }
  });
  if (!look.mannequin && look.realism !== false) {
    const r = typeof look.realism === "object" ? look.realism : {};
    if (r.skin !== false) {
      applyRealisticSkin(person, {
        sssStrength: 0.72,
        poreStrength: 0.28,
        translucency: 0.3,
      });
    }
    if (r.eyes !== false) {
      applyRealisticEyes(person);
    }
    if (r.hair !== false) {
      applyRealisticHair(person, { configureTransparency: false });
    }
    if (r.fabric !== false) {
      applyFabricWeave(person, {
        kind: "plain",
        repeat: 28,
        normalScale: 0.35,
        sheen: fromRecipe ? undefined : 0,
      });
    }
  }
  return person;
}

const RETRY_DELAYS_MS = [150, 400] as const;
const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ConnectionRefused",
  "FailedToOpenSocket",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);
const TRANSIENT_MSG =
  /\b(?:failed to fetch|fetch failed|network\s*error|load failed|unable to connect|connection reset|connection refused|socket hang up|socket closed|econnreset|econnrefused|etimedout|epipe|broken pipe|timed out|timeout)\b/i;

function httpStatusOf(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const rec = err as { status?: unknown; response?: { status?: unknown }; message?: unknown };
  if (typeof rec.response?.status === "number") return rec.response.status;
  if (typeof rec.status === "number") return rec.status;
  if (typeof rec.message === "string") {
    const m = /\bresponded with (\d{3})\b/.exec(rec.message);
    if (m) return Number(m[1]);
  }
  return null;
}

function isTransientLoadError(err: unknown): boolean {
  const status = httpStatusOf(err);
  if (status !== null) return status >= 500 && status <= 599;
  if (
    !err ||
    typeof err !== "object" ||
    err instanceof SyntaxError ||
    err instanceof RangeError ||
    err instanceof ReferenceError
  )
    return false;
  const rec = err as { code?: unknown; cause?: unknown; message?: unknown; name?: unknown };
  if (rec.name === "AbortError") return false;
  if (typeof rec.code === "string" && TRANSIENT_CODES.has(rec.code)) return true;
  if (typeof rec.message === "string" && TRANSIENT_MSG.test(rec.message)) return true;
  return rec.cause !== undefined && rec.cause !== err && isTransientLoadError(rec.cause);
}

async function retryLoad<T>(load: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await load();
    } catch (err) {
      lastError = err;
      if (attempt === RETRY_DELAYS_MS.length || !isTransientLoadError(err)) throw err;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw lastError;
}

const people = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export const setPersonTextureLoader = (loader: KTX2Loader) => void people.setKTX2Loader(loader);

export async function loadPerson(url: string, look: PersonLook = {}): Promise<THREE.Object3D> {
  const { scene } = await retryLoad(() => people.loadAsync(url));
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
    ? await retryLoad(() =>
        new FBXLoader().loadAsync(url).then((fbx) => ({ source: fbx, clips: fbx.animations })),
      )
    : await retryLoad(() =>
        new GLTFLoader()
          .setMeshoptDecoder(MeshoptDecoder)
          .loadAsync(url)
          .then((gltf) => ({ source: gltf.scene, clips: gltf.animations })),
      );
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
