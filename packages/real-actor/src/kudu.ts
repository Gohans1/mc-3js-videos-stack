import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { loadGltfAsset, type ModelLoaderFn, NOISE_GLSL, releaseGltfAssets, smooth, tapered } from "./noise";
import {
  attachCloneAssetsOwnership,
  attachOwnedTexturesOwnership,
  collectUnsharedModelTextures,
  dedupActorSkeletons,
  disposePersonClone,
  markSharedCacheAssets,
  releaseCloneOwnership,
  shareCloneOwnership,
  stripSharedUserData,
} from "./person";
import { createQuadrupedRig, type QuadrupedClipMix, QuadrupedRig } from "./quadruped";
import { attachMaterialShaderHook } from "./skin";

export { releaseGltfAssets };

const TALL = 1.36;
const MODEL_SHOULDER = 1.5;

export const KUDU_SPRINT = { metres: 5.6, seconds: 1 / 3 } as const;

export const KUDU_ASSETS = [
  {
    id: "elk-kudu-model",
    kind: "animal",
    origin: "edited",
    title: "Kudu",
    path: "/models/elk.glb",
    license: "CC BY 4.0",
    author: "WildMesh 3D",
    source: "Sketchfab 787834f9caa2474d9f1814b807c072d7 (metalRough converted)",
  },
] as const;

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function dyeKuduCoat(paint: THREE.MeshPhysicalMaterial, seed: number): () => void {
  return attachMaterialShaderHook(paint, "real-actor-kudu-hide", "ra-kudu-hide-v1", (shader) => {
    shader.uniforms.uSeed = { value: seed };
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vHide;",
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\nvHide = position;",
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      `#include <common>\nvarying vec3 vHide;\nuniform float uSeed;\n${NOISE_GLSL}`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      `#include <map_fragment>
      float deep = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
      float tone = clamp(pow(deep / 0.2, 0.42), 0.3, 1.3);
      float drift = nFbm(vec2(vHide.z * 5.0 + uSeed, vHide.y * 6.0)) - 0.5;
      vec3 coat = mix(vec3(0.262, 0.215, 0.158), vec3(0.39, 0.335, 0.262), 1.0 - smoothstep(0.86, 1.12, vHide.y + 0.1 * drift));
      coat = mix(coat, vec3(0.13, 0.085, 0.055), 0.85 * smoothstep(1.36, 1.56, vHide.y + 0.12 * drift) * (1.0 - smoothstep(0.3, 0.5, vHide.z)));
      coat = mix(coat, vec3(0.37, 0.24, 0.125), 1.0 - smoothstep(0.62, 0.82, vHide.y));
      coat *= 1.0 + 0.5 * drift;
      float flank = (1.0 - smoothstep(0.28, 0.42, vHide.z)) * smoothstep(-0.78, -0.66, vHide.z) * smoothstep(0.94, 1.12, vHide.y + 0.16 * drift);
      float across = (vHide.z + 0.06 * (nFbm(vec2(vHide.y * 4.0 + uSeed, vHide.z * 3.0)) - 0.5) + 0.05 * (vHide.y - 1.2)) / 0.14;
      float line = abs(across - floor(across + 0.5)) * 0.14;
      float broken = 0.35 + 0.65 * smoothstep(0.25, 0.5, nFbm(vec2(vHide.y * 9.0, floor(across + 0.5) * 5.3 + uSeed)));
      coat = mix(coat, vec3(0.8, 0.72, 0.6), flank * broken * 0.55 * (1.0 - smoothstep(0.003, 0.013, line)));
      diffuseColor.rgb = mix(diffuseColor.rgb, coat * tone, 0.88);`,
    );
  });
}

function buildCorkscrewHorns(antlers: THREE.Mesh): THREE.Mesh[] {
  const at = antlers.geometry.getAttribute("position");
  const p = V(0, 0, 0);
  const spots = Array.from({ length: at.count }, (_, i) =>
    p.fromBufferAttribute(at, i).applyMatrix4(antlers.matrixWorld).clone(),
  );
  const low = spots.length > 0 ? Math.min(...spots.map((s) => s.y)) : 0;
  const matter = new THREE.MeshStandardMaterial({
    name: "Kudu horn",
    color: "#4a3828",
    roughness: 0.55,
  });
  return [-1, 1].map((side) => {
    const root = V(0, 0, 0);
    const near = spots.filter((s) => s.x * side > 0 && s.y < low + 0.05);
    if (near.length > 0) {
      near.forEach((s) => root.addScaledVector(s, 1 / near.length));
    } else {
      root.set(side * 0.08, low, 0);
    }
    const along = V(side * 0.42, 1, -0.46).normalize();
    const out = V(side, 0, 0).addScaledVector(along, -side * along.x).normalize();
    const back = along.clone().cross(out);
    const curl = new THREE.CatmullRomCurve3(
      Array.from({ length: 40 }, (_, i) => {
        const u = i / 39;
        const turn = u * Math.PI * 2 * 2.1;
        const wide = 0.1 * smooth(u, 0, 0.3) * (1 - 0.35 * u);
        return root
          .clone()
          .addScaledVector(along, -0.03 + 1.02 * u)
          .addScaledVector(out, wide * Math.cos(turn))
          .addScaledVector(back, wide * Math.sin(turn) * side);
      }),
    );
    const horn = new THREE.Mesh(
      tapered(curl, 90, 10, 0.04, (u) => (1 - u) ** 0.75),
      matter,
    );
    horn.name = "Horn";
    horn.castShadow = true;
    return horn;
  });
}

export interface CastHerdOptions {
  coat?: "kudu" | "elk";
  modelUrl?: string;
  loadModel?: ModelLoaderFn;
  seed?: number;
}

export type KuduActor = QuadrupedRig & {
  dispose(): void;
};

const kuduCoatModes = new WeakMap<QuadrupedRig, "kudu" | "elk">();

export async function castHerd(
  count: number,
  bulls: readonly number[],
  opts: CastHerdOptions = {},
): Promise<KuduActor[]> {
  const coatMode = opts.coat ?? "kudu";
  const baseSeed = opts.seed ?? 11;
  const model = await loadGltfAsset(opts.modelUrl ?? "/models/elk.glb", "Kudu", opts.loadModel);
  const externalSharedRoot = Boolean(
    opts.loadModel && (model.userData?.shared || model.userData?.cached),
  );
  if (opts.loadModel) {
    if (externalSharedRoot) markSharedCacheAssets(model);
    else {
      const ownedTextures = collectUnsharedModelTextures(model);
      attachCloneAssetsOwnership(model);
      attachOwnedTexturesOwnership(model, ownedTextures);
    }
  }
  try {
    model.updateMatrixWorld(true);
    const herdAnimations = model.animations.map((srcClip) => {
      const clip = srcClip.clone();
      clip.tracks = clip.tracks.filter(
        (track) =>
          !(
            clip.name.startsWith("Sprint") &&
            track.name.startsWith("RigRoot") &&
            track.name.endsWith(".position")
          ),
      );
      return clip;
    });
    const bullSet = new Set(bulls);
    const cleanupKudu = (
      detachHooks: readonly (() => void)[],
      spawnedHorns: readonly THREE.Mesh[],
      root: THREE.Object3D,
    ) => {
      for (const detach of detachHooks) detach();
      const hornMats = new Set<THREE.Material>();
      for (const horn of spawnedHorns) {
        horn.removeFromParent();
        horn.geometry.dispose();
        const mats = Array.isArray(horn.material) ? horn.material : [horn.material];
        for (const mat of mats) {
          if (mat) hornMats.add(mat);
        }
      }
      for (const mat of hornMats) mat.dispose();
      disposePersonClone(root);
      root.removeFromParent();
    };
    const herd: KuduActor[] = [];
    try {
      for (let i = 0; i < count; i++) {
        const own = clone(model);
        shareCloneOwnership(model, own);
        const detachHooks: (() => void)[] = [];
        const spawnedHorns: THREE.Mesh[] = [];
        let pushed = false;
        try {
          dedupActorSkeletons(own);
          own.animations = herdAnimations;
          own.updateMatrixWorld(true);
          const antlers: THREE.Mesh[] = [];
          own.traverse((m) => {
            if (!(m instanceof THREE.Mesh)) return;
            m.castShadow = m.receiveShadow = true;
            m.frustumCulled = false;
            const name = (m.material as THREE.Material).name;
            if (name === "Chifre") antlers.push(m);
            const paint = (m.material as THREE.MeshPhysicalMaterial).clone();
            stripSharedUserData(paint);
            paint.roughness = Math.max(paint.roughness, 0.94);
            paint.metalness = 0;
            if ("ior" in paint) paint.ior = 1.45;
            if ("specularColor" in paint && paint.specularColor) paint.specularColor.set(1, 1, 1);
            if ("specularIntensity" in paint) paint.specularIntensity = 0.2;
            if (coatMode === "kudu" && (name === "Head" || name === "Body")) {
              detachHooks.push(dyeKuduCoat(paint, baseSeed + i * 3.7));
            }
            m.material = paint;
          });
          const isBull = bullSet.has(i);
          for (const m of antlers) {
            if (coatMode === "kudu") {
              m.visible = false;
              if (isBull) {
                for (const horn of buildCorkscrewHorns(m)) {
                  (m.parent ?? own).attach(horn);
                  spawnedHorns.push(horn);
                }
              }
            } else {
              m.visible = isBull;
            }
          }
          const rig = createQuadrupedRig(`Kudu ${i + 1}`, own, { rename: (n) => n });
          rig.root.scale.setScalar((TALL / MODEL_SHOULDER) * (isBull ? 1 : 0.88));
          kuduCoatModes.set(rig, coatMode);
          let disposed = false;
          herd.push(
            Object.assign(rig, {
              dispose() {
                if (disposed) return;
                disposed = true;
                cleanupKudu(detachHooks, spawnedHorns, rig.root);
              },
            }),
          );
          pushed = true;
        } finally {
          if (!pushed) cleanupKudu(detachHooks, spawnedHorns, own);
        }
      }
      return herd;
    } catch (err) {
      for (const actor of herd) actor.dispose();
      throw err;
    }
  } finally {
    if (!externalSharedRoot) disposePersonClone(model);
    else releaseCloneOwnership(model);
  }
}

export type Herd = KuduActor[];

export interface KuduPose {
  at: readonly [x: number, y: number, z: number];
  yaw: number;
  pitch?: number;
  roll?: number;
  clip?: "Stand_Breathing_01" | "Stand_Eating_01" | "Walk" | "WalkSlow" | "Trot" | "Run" | "Sneak" | "Sprint" | "Death_Stand_R01_DeathPose";
  clips?: QuadrupedClipMix;
  time?: number;
  metres?: number;
  earScale?: number;
  earFlick?: number | readonly [left: number, right: number];
  tail?: readonly [down?: number, wag?: number];
  neck?: readonly [up?: number, side?: number];
}

const GAIT = /^(?:Walk|WalkSlow|Trot|Run|Sneak)[LR]?$/;
const alongThePath = (clip: string, bone: THREE.Object3D) => bone.name.startsWith("RigRoot") && GAIT.test(clip);

export function poseKudu(kudu: QuadrupedRig, p: KuduPose, index = 0): void {
  kudu.root.position.set(p.at[0], p.at[1], p.at[2]);
  kudu.root.rotation.set(p.pitch ?? 0, p.yaw, p.roll ?? 0, "YXZ");
  if (p.clips) {
    kudu.play(p.clips, alongThePath);
  } else if (p.clip) {
    let phase = p.time ?? 0;
    if (p.metres !== undefined) {
      const stride =
        p.clip === "Sprint"
          ? { metres: KUDU_SPRINT.metres * kudu.root.scale.x, seconds: KUDU_SPRINT.seconds }
          : GAIT.test(p.clip) && kudu.bones.has("RigRoot_01")
            ? kudu.travel(p.clip, "RigRoot_01")
            : null;
      if (stride && stride.metres > 1e-4) phase = 0.07 * index + (p.metres / stride.metres) * stride.seconds;
    }
    kudu.play([[p.clip, phase, 1]], alongThePath);
  } else {
    kudu.play([]);
  }
  dressKudu(kudu, p);
  kudu.root.updateMatrixWorld(true);
}

export function dressKudu(kudu: QuadrupedRig, p: Pick<KuduPose, "earScale" | "earFlick" | "tail" | "neck">): void {
  const earScale = p.earScale ?? (kuduCoatModes.get(kudu) === "elk" ? 1 : 1.5);
  const [left, right] =
    p.earFlick === undefined
      ? [undefined, undefined]
      : typeof p.earFlick === "number"
        ? [p.earFlick, p.earFlick]
        : p.earFlick;
  for (const [ear, k, sign] of [
    ["RigLEar1_026", left, 1],
    ["RigREar1_028", right, -1],
  ] as const) {
    if (!kudu.bones.has(ear)) continue;
    kudu.bone(ear).scale.setScalar(earScale);
    if (k !== undefined) kudu.turn(ear, 0, 0.7 * k * sign);
  }
  if (p.tail && kudu.bones.has("RigTail1_035")) {
    kudu.turn("RigTail1_035", p.tail[0] ?? 0, p.tail[1] ?? 0);
  }
  if (p.neck && kudu.bones.has("RigNeck3_021")) {
    kudu.turn("RigNeck3_021", p.neck[0] ?? 0, p.neck[1] ?? 0);
  }
}

export function poseHerd(
  herd: readonly QuadrupedRig[],
  poses: readonly KuduPose[] | ((kudu: QuadrupedRig, index: number) => KuduPose),
): void {
  herd.forEach((kudu, i) => {
    const pose = typeof poses === "function" ? poses(kudu, i) : poses[i];
    if (pose) poseKudu(kudu, pose, i);
  });
}
