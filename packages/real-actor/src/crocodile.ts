import * as THREE from "three";

import { loadGltfAsset, type ModelLoaderFn, releaseGltfAssets } from "./noise";
import {
  attachOwnedTexturesOwnership,
  collectUnsharedModelTextures,
  disposePersonClone,
  disposeSupersededMaterials,
  isSharedMaterial,
  markSharedCacheAssets,
  stripSharedUserData,
} from "./person";
import { attachMaterialShaderHook } from "./skin";

export { releaseGltfAssets };

export const WATER_UNDERWATER_LAYER = 1;
export const CROCODILE_NATIVE_TO_METRES = 4.69;
export const CROCODILE_BELT_BONE = "Cervical_01";
export const CROCODILE_CRATER_BONES = ["ManusL", "ManusR", "PesL", "PesR"] as const;

export const CROCODILE_ASSETS = [
  {
    id: "nile-crocodile-model",
    kind: "animal",
    origin: "edited",
    title: "Nile crocodile",
    path: "/models/nile-crocodile-4k.glb",
    license: "CC BY 4.0",
    author: "Animal Animator",
    source: "Sketchfab e1c06a4e9d7044a1a72f4e5933b1a5a2",
    url: "https://sketchfab.com/3d-models/nile-crocodile-crocodylus-niloticus-animated-e1c06a4e9d7044a1a72f4e5933b1a5a2",
  },
] as const;

export const CROCODILE_CLIPS = {
  idle: "Idle_Blink_Nictitating",
  walk: "Walk_HighWalk",
  swim: "Swim",
  bask: "Idle_Bask_Gape",
  lunge: "Bite_Lunge",
  thrash: "Death_Roll",
} as const;

export type CrocodileClipKey = keyof typeof CROCODILE_CLIPS;
export type CrocodileClipName = (typeof CROCODILE_CLIPS)[CrocodileClipKey];

export const CROCODILE_BOUNDS = {
  length: 4.6007,
  width: 1.6591,
  height: 0.7722,
  walkMetresPerCycle: 0.785,
  walkSeconds: 1.3333,
  feet: {
    side: 0.62,
    front: 1.0,
    rear: -0.31,
  },
} as const;

export interface CrocodileRigSegment {
  readonly bones: readonly string[];
  readonly parent?: string;
  readonly stiff: number;
  readonly damp: number;
  readonly hinge?: readonly [number, number];
}

const legSegments = (
  side: "L" | "R",
  parent: string,
  bones: readonly [string, string, string],
  stiffness: readonly [number, number, number],
): [string, CrocodileRigSegment][] => {
  const prefix = parent === "chest" ? "arm" : "leg";
  return bones.map((b, i) => [
    `${prefix}${i + 1}${side}`,
    {
      bones: [`${b}${side}`],
      parent: i ? `${prefix}${i}${side}` : parent,
      stiff: stiffness[i]!,
      damp: stiffness[i]! * 0.055,
    },
  ]);
};

const ARM_BONES = ["Humerus", "Radius_Ulna", "Manus"] as const;
const LEG_BONES = ["Femur", "Tibia_Fibula", "Pes"] as const;

export const CROCODILE_RIG_SEGMENTS: Record<string, CrocodileRigSegment> = {
  pelvis: { bones: ["Sacrum"], stiff: 0, damp: 0 },
  belly: { bones: ["Dorsal_01", "Dorsal_02"], parent: "pelvis", stiff: 2600, damp: 130 },
  chest: { bones: ["Dorsal_03"], parent: "belly", stiff: 2600, damp: 130 },
  neck: { bones: ["Cervical_01", "Cervical_02"], parent: "chest", stiff: 1000, damp: 55 },
  skull: { bones: ["Skull"], parent: "neck", stiff: 650, damp: 30 },
  jaw: { bones: ["Mandible"], parent: "skull", hinge: [0, 0.75], stiff: 300, damp: 9 },
  tail1: { bones: ["Caudal_01", "Caudal_02"], parent: "pelvis", stiff: 1200, damp: 65 },
  tail2: { bones: ["Caudal_03", "Caudal_04"], parent: "tail1", stiff: 620, damp: 32 },
  tail3: { bones: ["Caudal_05", "Caudal_06"], parent: "tail2", stiff: 260, damp: 13 },
  tail4: { bones: ["Caudal_07", "Caudal_08"], parent: "tail3", stiff: 90, damp: 4.5 },
  tail5: { bones: ["Caudal_09", "Caudal_10"], parent: "tail4", stiff: 26, damp: 1.2 },
  ...Object.fromEntries([
    ...legSegments("L", "chest", ARM_BONES, [130, 70, 16]),
    ...legSegments("R", "chest", ARM_BONES, [130, 70, 16]),
    ...legSegments("L", "pelvis", LEG_BONES, [200, 95, 26]),
    ...legSegments("R", "pelvis", LEG_BONES, [200, 95, 26]),
  ]),
};

export interface CrocodileTone {
  back: THREE.ColorRepresentation;
  flank: THREE.ColorRepresentation;
  wet: number;
}

export type CrocodileToneName = "olive" | "dusky" | "pale" | "young";

export const CROCODILE_TONES: Record<CrocodileToneName, CrocodileTone> = {
  olive: { back: new THREE.Color(0.165, 0.158, 0.075), flank: new THREE.Color(0.245, 0.235, 0.125), wet: 0.2 },
  dusky: { back: new THREE.Color(0.2, 0.175, 0.09), flank: new THREE.Color(0.38, 0.33, 0.17), wet: 0.3 },
  pale: { back: new THREE.Color(0.27, 0.25, 0.15), flank: new THREE.Color(0.46, 0.42, 0.26), wet: 0.25 },
  young: { back: new THREE.Color(0.24, 0.23, 0.1), flank: new THREE.Color(0.5, 0.46, 0.22), wet: 0.3 },
};

export interface CrocodilePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch?: number;
  roll?: number;
  idle?: number;
  walk?: number;
  walked?: number;
  swim?: number;
  swum?: number;
  gape?: number;
  headUp?: number;
  headTurn?: number;
  bend?: number;
  tailSway?: number;
  tailPhase?: number;
  breath?: number;
  wet?: number;
  waterLevel?: number;
  bask?: number;
  basked?: number;
  lunge?: number;
  lunged?: number;
  thrash?: number;
  thrashed?: number;
  sleep?: number;
  sprawl?: number;
}

export interface CrocodileOptions {
  name?: string;
  size?: number;
  tone?: CrocodileToneName | CrocodileTone;
  modelUrl?: string;
  loadModel?: ModelLoaderFn;
  inWater?: boolean;
  waterLevel?: number;
}

export interface CrocodileUniforms {
  readonly uBack: { value: THREE.Color };
  readonly uFlank: { value: THREE.Color };
  readonly uWet: { value: number };
  readonly uWaterLevel: { value: number };
}

export interface CrocodileHandle {
  readonly root: THREE.Group;
  readonly model: THREE.Object3D;
  readonly size: number;
  readonly tone: CrocodileTone;
  readonly tones: CrocodileUniforms;
  readonly bones: ReadonlyMap<string, THREE.Bone>;
  bone(name: string): THREE.Bone;
  pose(p: CrocodilePose): void;
  setInWater(inWater: boolean): void;
  setWaterLevel(waterLevel: number): void;
  dispose(): void;
}

const LID_CLOSE = 0.55;
const DORSAL = ["Dorsal_01", "Dorsal_02", "Dorsal_03"] as const;
const NECK = ["Cervical_01", "Cervical_02", "Skull"] as const;
const NECK_TURN_SHARE = [0.3, 0.35, 0.35] as const;
const NECK_LIFT_SHARE = [0.35, 0.3, 0.35] as const;
const LIMBS = [
  ["HumerusL", 1.1],
  ["Radius_UlnaL", 0.6],
  ["HumerusR", 1.1],
  ["Radius_UlnaR", 0.6],
  ["FemurL", 0.45],
  ["Tibia_FibulaL", 0.35],
  ["FemurR", 0.45],
  ["Tibia_FibulaR", 0.35],
] as const;
const TAIL = Array.from({ length: 10 }, (_, i) => `Caudal_${String(i + 1).padStart(2, "0")}`);

const GREY_SCALES = [
  [0.06, 0.1795, 0.186],
  [0.0715, 0.1815, 0.1335],
  [0.0915, 0.157, 0.137],
].map((p) => `vec3(${p.map((v) => (v * CROCODILE_NATIVE_TO_METRES).toFixed(4)).join(", ")})`);

const HIDE_GLSL = `#include <common>
const vec3 GREY_SCALES[3] = vec3[3](${GREY_SCALES.join(", ")});
varying vec3 vHideN;
varying float vHideY;
varying vec3 vHideP;
varying vec3 vHideBind;
uniform vec3 uBack, uFlank;
uniform float uWet, uWaterLevel;
vec2 hideHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float hideCells(vec2 p) {
  vec2 c = floor(p), f = fract(p);
  float a = 8.0, b = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y);
    vec2 d = o + 0.5 + (hideHash(c + o) - 0.5) * 0.95 - f;
    float l = dot(d, d);
    if (l < a) { b = a; a = l; } else if (l < b) b = l;
  }
  return smoothstep(0.02, 0.34, sqrt(b) - sqrt(a));
}
float hideGrain(vec3 p, vec3 w) {
  const float size = 92.0;
  float h = 0.0;
  if (w.x > 0.08) h += w.x * hideCells(p.zy * size * vec2(0.72, 1.0));
  if (w.y > 0.08) h += w.y * hideCells(p.zx * size * vec2(0.72, 1.0));
  if (w.z > 0.08) h += w.z * hideCells(p.xy * size);
  return h;
}
vec3 hideBump(vec3 pos, vec3 n, float side) {
  vec3 px = dFdx(vHideP), py = dFdy(vHideP);
  float seen = 1.0 - smoothstep(0.0012, 0.0027, max(length(px), length(py)));
  if (seen <= 0.0) return n;
  vec3 w = pow(abs(vHideBind), vec3(4.0));
  w /= w.x + w.y + w.z;
  float h = hideGrain(vHideP, w);
  float hx = hideGrain(vHideP + px, w) - h, hy = hideGrain(vHideP + py, w) - h;
  vec3 sx = normalize(dFdx(pos)) * length(dFdx(pos)), sy = dFdy(pos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * side;
  vec3 g = sign(det) * (hx * r1 + hy * r2) * 0.0006 * seen;
  return normalize(abs(det) * n - g);
}`;

function swapChunk(source: string, from: string, to: string): string {
  if (!source.includes(from)) throw new Error(`croc-hide shader has no "${from}"`);
  return source.replace(from, to);
}

function resolveTone(tone?: CrocodileToneName | CrocodileTone): CrocodileTone {
  if (!tone) return CROCODILE_TONES.olive;
  if (typeof tone === "string") return CROCODILE_TONES[tone];
  return tone;
}

interface ClonedMaterialBinding {
  mesh: THREE.SkinnedMesh;
  orig: THREE.Material;
  cloned: THREE.Material;
}

function dressCrocodile(
  root: THREE.Object3D,
  tone: CrocodileTone,
  waterLevel: number,
  hasCustomLoader: boolean,
  detachHooks: (() => void)[],
  clonedMaterials: ClonedMaterialBinding[],
): CrocodileUniforms {
  const done = new Map<THREE.Material, THREE.Material>();
  const tones: CrocodileUniforms = {
    uBack: { value: new THREE.Color(tone.back) },
    uFlank: { value: new THREE.Color(tone.flank) },
    uWet: { value: tone.wet },
    uWaterLevel: { value: waterLevel },
  };
  root.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    o.frustumCulled = false;
    o.castShadow = o.receiveShadow = true;
    const source = o.material as THREE.MeshStandardMaterial;
    let mat = done.get(source);
    if (!mat) {
      const shouldClone = hasCustomLoader || isSharedMaterial(source);
      const copy = shouldClone ? source.clone() : source;
      if (shouldClone) stripSharedUserData(copy);
      mat = copy;
      done.set(source, copy);
      if (/Body|Eyelid/.test(source.name)) {
        copy.normalScale.set(0.9, -0.9);
        const detach = attachMaterialShaderHook(
          copy,
          "croc-hide",
          `croc-hide-${CROCODILE_NATIVE_TO_METRES.toFixed(2)}`,
          (shader) => {
            Object.assign(shader.uniforms, tones);
            shader.vertexShader = swapChunk(
              swapChunk(
                shader.vertexShader,
                "#include <common>",
                "#include <common>\nvarying vec3 vHideN;\nvarying float vHideY;\nvarying vec3 vHideP;\nvarying vec3 vHideBind;",
              ),
              "#include <project_vertex>",
              `#include <project_vertex>
vHideN = normalize(mat3(modelMatrix) * objectNormal);
vHideY = (modelMatrix * vec4(transformed, 1.0)).y;
vHideP = position * ${CROCODILE_NATIVE_TO_METRES.toFixed(2)};
vHideBind = normal;`,
            );
            let frag = swapChunk(shader.fragmentShader, "#include <common>", HIDE_GLSL);
            frag = swapChunk(
              frag,
              "#include <map_fragment>",
              `#include <map_fragment>
float hideUp = smoothstep(-0.15, 0.75, normalize(vHideN).y);
float slate;
float grey = 0.0;
float mouth;
{
  for (int i = 0; i < 3; i++) grey = max(grey, 1.0 - smoothstep(0.6, 1.0, distance(vHideP, GREY_SCALES[i]) / 0.062));
  float l = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  vec3 chroma = diffuseColor.rgb / max(l, 1e-3);
  slate = smoothstep(0.6, 0.2, chroma.r - chroma.b);
  chroma = mix(chroma, vec3(1.26, 0.98, 0.42), slate * mix(1.0, 0.75, hideUp));
  l = mix(l, l * 0.55 + 0.15, slate * (1.0 - hideUp));
  vec3 own = diffuseColor.rgb;
  float pink = smoothstep(0.07, 0.2, own.r - own.g);
  float ivory = smoothstep(0.42, 0.62, l);
  mouth = pink;
  vec3 hide = mix(l, 0.36, 0.06) * mix(vec3(1.0), chroma, mix(0.72, 1.0, slate * (1.0 - hideUp))) * mix(uFlank, uBack, hideUp);
  diffuseColor.rgb = mix(hide, own * 0.62, max(pink, ivory * 0.8));
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(l, 0.34, 0.35) * vec3(1.26, 0.98, 0.42) * uFlank, grey * 0.85);
}`,
            );
            frag = swapChunk(
              frag,
              "#include <roughnessmap_fragment>",
              `#include <roughnessmap_fragment>
{
  float splash = 1.0 - smoothstep(0.0, 0.16, vHideY - uWaterLevel);
  float w = clamp(uWet + splash * 0.6, 0.0, 1.0);
  roughnessFactor = mix(max(roughnessFactor, 0.7), clamp(roughnessFactor * 0.55, 0.32, 0.5), w);
  diffuseColor.rgb *= mix(1.0, 0.74, w);
  roughnessFactor = mix(roughnessFactor, 0.34, mouth * 0.8);
}`,
            );
            frag = swapChunk(
              frag,
              "#include <normal_fragment_maps>",
              `#include <normal_fragment_maps>
normal = normalize(mix(normal, nonPerturbedNormal, max(0.65 * slate * (1.0 - grey), 0.14) * (1.0 - hideUp)));
normal = hideBump(-vViewPosition, normal, faceDirection);`,
            );
            shader.fragmentShader = frag;
          },
        );
        detachHooks.push(detach);
      }
      if (source.name.endsWith("Eye")) copy.roughness = 0.08;
      if (/Tongue/.test(source.name)) {
        copy.color.setRGB(0.86, 0.66, 0.6);
        copy.normalScale.set(0.3, -0.3);
        copy.roughness = 0.45;
      }
    }
    if (mat !== source) {
      clonedMaterials.push({ mesh: o, orig: source, cloned: mat });
    }
    o.material = mat;
  });
  return tones;
}

export async function loadCrocodile(opts: CrocodileOptions = {}): Promise<CrocodileHandle> {
  const name = opts.name ?? "Crocodile";
  const size = opts.size ?? 1;
  const tone = resolveTone(opts.tone);
  const modelUrl = opts.modelUrl ?? CROCODILE_ASSETS[0].path;
  const model = await loadGltfAsset(modelUrl, name, opts.loadModel);
  const externalSharedRoot = Boolean(
    opts.loadModel && (model.userData?.shared || model.userData?.cached),
  );
  if (externalSharedRoot) {
    markSharedCacheAssets(model);
  }
  const rawModelTextures =
    opts.loadModel && !externalSharedRoot ? collectUnsharedModelTextures(model) : undefined;

  const root = new THREE.Group();
  root.name = name;
  root.rotation.order = "YXZ";
  model.scale.multiplyScalar(CROCODILE_NATIVE_TO_METRES * size);
  root.add(model);

  const detachHooks: (() => void)[] = [];
  const clonedMaterials: ClonedMaterialBinding[] = [];
  let mixer: THREE.AnimationMixer | undefined;

  try {
    const tones = dressCrocodile(
      model,
      tone,
      opts.waterLevel ?? 0,
      Boolean(opts.loadModel),
      detachHooks,
      clonedMaterials,
    );
    const setInWater = (v: boolean) => {
      root.traverse((c) => {
        if (v) c.layers.enable(WATER_UNDERWATER_LAYER);
        else c.layers.disable(WATER_UNDERWATER_LAYER);
      });
    };
    setInWater(opts.inWater ?? true);

    const bones = new Map<string, THREE.Bone>();
    model.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const boneObj = o as THREE.Bone;
      bones.set(boneObj.name, boneObj);
      if (!/^(?:Dorsal|Cervical|Tongue|Caudal)_\d{2}$/.test(boneObj.name)) {
        const stripped = boneObj.name.replace(/_\d+$/, "");
        if (stripped !== boneObj.name) bones.set(stripped, boneObj);
      }
    });

    const bone = (boneName: string): THREE.Bone => {
      const b = bones.get(boneName);
      if (!b) throw new Error(`the crocodile has no bone ${boneName}`);
      return b;
    };

    const activeMixer = new THREE.AnimationMixer(model);
    mixer = activeMixer;
    const action = (clipName: string) => {
      const found = model.animations.find((a) => a.name === clipName);
      if (!found) throw new Error(`the crocodile has no clip ${clipName}`);
      const a = activeMixer.clipAction(found);
      a.play();
      return a;
    };
    const actions = {
      idle: action(CROCODILE_CLIPS.idle),
      walk: action(CROCODILE_CLIPS.walk),
      swim: action(CROCODILE_CLIPS.swim),
      bask: action(CROCODILE_CLIPS.bask),
      lunge: action(CROCODILE_CLIPS.lunge),
      thrash: action(CROCODILE_CLIPS.thrash),
    };

    const openEyes: [THREE.Bone, THREE.Quaternion][] = [];
    for (const track of actions.walk.getClip().tracks) {
      const lid = /^(Nictitating_Membrane.*?)(?:_\d+)?\.quaternion$/.exec(track.name)?.[1];
      if (lid) openEyes.push([bone(lid), new THREE.Quaternion().fromArray(track.values)]);
    }
    if (openEyes.length !== 2) throw new Error("the crocodile needs two inner eyelids");

    const clipCache = new Map<THREE.Bone, THREE.Quaternion>();
    const upAxis = new THREE.Vector3(0, 1, 0);
    const rightAxis = new THREE.Vector3(1, 0, 0);
    const tmpParentQuat = new THREE.Quaternion();
    const tmpInvRootQuat = new THREE.Quaternion();
    const tmpSpinQuat = new THREE.Quaternion();
    const tmpLocalSpin = new THREE.Quaternion();

    const turn = (boneName: string, axis: THREE.Vector3, angle: number) => {
      if (Math.abs(angle) < 1e-5) return;
      const b = bone(boneName);
      b.parent!.updateWorldMatrix(true, false);
      b.parent!.getWorldQuaternion(tmpParentQuat);
      root.getWorldQuaternion(tmpInvRootQuat).invert();
      tmpParentQuat.premultiply(tmpInvRootQuat);
      tmpSpinQuat.setFromAxisAngle(axis, angle);
      tmpLocalSpin.copy(tmpParentQuat).invert().multiply(tmpSpinQuat).multiply(tmpParentQuat);
      b.quaternion.premultiply(tmpLocalSpin);
    };

    const pose = (p: CrocodilePose) => {
      const walk = THREE.MathUtils.clamp(p.walk ?? 0, 0, 1);
      const swim = THREE.MathUtils.clamp(p.swim ?? 0, 0, 1);
      const bask = THREE.MathUtils.clamp(p.bask ?? 0, 0, 1);
      const lunge = THREE.MathUtils.clamp(p.lunge ?? 0, 0, 1);
      const thrash = THREE.MathUtils.clamp(p.thrash ?? 0, 0, 1);

      actions.idle.time = THREE.MathUtils.euclideanModulo(p.idle ?? 0, 8);
      actions.walk.time =
        THREE.MathUtils.euclideanModulo(
          (p.walked ?? 0) / (CROCODILE_BOUNDS.walkMetresPerCycle * size),
          1,
        ) * CROCODILE_BOUNDS.walkSeconds;
      actions.swim.time = THREE.MathUtils.euclideanModulo(p.swum ?? 0, 1);
      actions.bask.time = THREE.MathUtils.clamp(p.basked ?? 1.5, 0, 6);
      actions.lunge.time = THREE.MathUtils.clamp(p.lunged ?? 0, 0, 2);
      actions.thrash.time = THREE.MathUtils.euclideanModulo(
        p.thrashed ?? 0,
        actions.thrash.getClip().duration,
      );

      const still = (1 - swim) * (1 - walk) * (1 - thrash);
      actions.thrash.setEffectiveWeight((1 - swim) * (1 - walk) * thrash);
      actions.swim.setEffectiveWeight(swim);
      actions.walk.setEffectiveWeight((1 - swim) * walk);
      actions.lunge.setEffectiveWeight(still * lunge);
      actions.bask.setEffectiveWeight(still * (1 - lunge) * bask);
      actions.idle.setEffectiveWeight(still * (1 - lunge) * (1 - bask));

      for (const [b, q] of clipCache) b.quaternion.copy(q);
      activeMixer.update(0);
      for (const b of bones.values()) {
        const saved = clipCache.get(b);
        if (saved) saved.copy(b.quaternion);
        else clipCache.set(b, b.quaternion.clone());
      }
      if (swim > 0) for (const [lid, open] of openEyes) lid.quaternion.copy(open);

      tones.uWet.value = p.wet ?? THREE.MathUtils.lerp(tone.wet, 0.7, swim);
      if (p.waterLevel !== undefined) tones.uWaterLevel.value = p.waterLevel;

      root.position.set(p.x, p.y, p.z);
      root.rotation.set(p.pitch ?? 0, p.yaw, p.roll ?? 0, "YXZ");
      root.updateMatrixWorld(true);

      const bend = p.bend ?? 0;
      const lift = (p.headUp ?? 0) - 0.24 * walk * (1 - swim);
      for (const n of DORSAL) turn(n, upAxis, bend * 0.1);
      NECK.forEach((n, i) => turn(n, upAxis, bend * 0.16 + (p.headTurn ?? 0) * NECK_TURN_SHARE[i]!));
      NECK.forEach((n, i) => turn(n, rightAxis, -lift * NECK_LIFT_SHARE[i]!));

      const sway = p.tailSway ?? 0;
      TAIL.forEach((n, i) =>
        turn(
          n,
          upAxis,
          -bend * 0.11 + sway * (0.35 + i * 0.1) * 0.22 * Math.sin((p.tailPhase ?? 0) - i * 0.55),
        ),
      );

      const chest = 1 + (p.breath ?? 0) * 0.07;
      bone("RibsL").scale.setScalar(chest);
      bone("RibsR").scale.setScalar(chest);

      const sprawl = p.sprawl ?? 0;
      for (const [n, angle] of LIMBS) turn(n, rightAxis, sprawl * angle);

      const sleep = p.sleep ?? 0;
      turn("Eyelid_UpperL", rightAxis, sleep * LID_CLOSE);
      turn("Eyelid_UpperR", rightAxis, sleep * LID_CLOSE);

      const gape = p.gape ?? 0;
      turn("Skull", rightAxis, -gape * 0.42);
      turn("Mandible", rightAxis, gape * 0.62);
      root.updateMatrixWorld(true);
    };

    if (rawModelTextures) {
      attachOwnedTexturesOwnership(model, rawModelTextures);
    }
    let disposed = false;
    return {
      root,
      model,
      size,
      tone,
      tones,
      bones,
      bone,
      pose,
      setInWater,
      setWaterLevel(y: number) {
        tones.uWaterLevel.value = y;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        activeMixer.stopAllAction();
        activeMixer.uncacheRoot(model);
        for (const detach of detachHooks) detach();
        const detachedOrigs = new Set<THREE.Material>();
        for (const { orig } of clonedMaterials) {
          if (!isSharedMaterial(orig)) detachedOrigs.add(orig);
        }
        disposeSupersededMaterials(root, detachedOrigs);
        disposePersonClone(root);
        root.removeFromParent();
      },
    };
  } catch (err) {
    mixer?.stopAllAction();
    mixer?.uncacheRoot(model);
    for (const detach of detachHooks) detach();
    if (!opts.loadModel) {
      disposePersonClone(root);
    } else {
      const disposed = new Set<THREE.Material>();
      for (const { mesh, orig, cloned } of clonedMaterials) {
        if (mesh.material === cloned) mesh.material = orig;
        if (!disposed.has(cloned)) {
          disposed.add(cloned);
          cloned.dispose();
        }
      }
    }
    root.removeFromParent();
    throw err;
  }
}
