import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { cloneFurCoat, type FurCoat, type FurTuft, scatterFurCoat } from "./fur";
import { fbm, lerp, loadGltfAsset, type ModelLoaderFn, releaseGltfAssets, roundTip, smooth, tapered } from "./noise";
import {
  attachOwnedTexturesOwnership,
  collectUnsharedModelTextures,
  dedupActorSkeletons,
  disposeGeometryPreservingShared,
  isSharedGeometry,
  isSharedMaterial,
  markSharedCacheAssets,
  releaseCloneOwnership,
  shareCloneOwnership,
  stripSharedUserData,
} from "./person";
import {
  type CanineEye,
  type CanineKindSpec,
  type CaninePose,
  createAnimalEyelids,
  createEyeball,
  createQuadrupedRig,
  QuadrupedRig,
} from "./quadruped";
import {
  attachMaterialShaderHook,
  closeUnsharedBitmap,
  type CreateCanvasFn,
  isPersistentTexture,
  stripMaterialShaderHook,
} from "./skin";

export { releaseGltfAssets };

export interface CanineEyeSpec {
  radius: number;
  sunk: number;
  pupil?: number;
  gloss?: number;
  lids?: { upper: number; lower: number; color: string };
}

export interface CanineSpec extends CanineKindSpec {
  file: string;
  count: number;
  floor: number;
  eyes: THREE.Vector3;
  nose: THREE.Vector3;
  iris: string;
  eye: CanineEyeSpec;
  brush?: readonly THREE.Vector3[];
  sheen: number;
  rootShade: number;
  bare?: (p: THREE.Vector3, color: THREE.Color) => boolean;
  thick?: (p: THREE.Vector3) => number;
  dye: (shade: THREE.Color, p: THREE.Vector3) => void;
  groom: (p: THREE.Vector3, out: FurTuft, patch: number) => void;
}

const light = (c: THREE.Color): number => c.r * 0.3 + c.g * 0.6 + c.b * 0.1;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const CREAM = new THREE.Color("#fff3e2");
const FOX = new THREE.Color("#d28a4a");

const WOLF: CanineSpec = {
  file: "/models/wolf.glb",
  count: 150_000,
  size: 0.78,
  floor: 0.656,
  eyes: V(0.073, 0.4, 0.79),
  nose: V(0, 0.29, 0.935),
  iris: "#c98f2a",
  eye: { radius: 0.026, sunk: 0.78 },
  lying: [0.22, 0.35],
  paws: { apart: 0.13, ahead: 0.42 },
  pant: 0,
  wag: 1,
  perk: 1,
  sheen: 0.35,
  rootShade: 0.5,
  thick: (p) => (p.z > 0.5 && p.y > 0.12 ? 4 : 1 + 1.2 * smooth(p.y, -0.14, -0.26)),
  groom(p, out, patch) {
    const leg = smooth(p.y, -0.12, -0.3);
    const face = smooth(p.z, 0.64, 0.78) * smooth(p.y, 0.0, 0.15);
    const ruff = smooth(p.z, 0.2, 0.45) * (1 - face) * smooth(p.y, -0.25, -0.05);
    const tail = smooth(p.z, -0.5, -0.6) * (1 - leg * smooth(Math.abs(p.x), 0.05, 0.1));
    out.length = lerp(0.04 + 0.032 * ruff + 0.012 * patch, 0.012, leg);
    out.length = lerp(out.length, 0.075, tail);
    out.length = lerp(out.length, 0.011, face);
    out.lift = 0.34 + 0.25 * ruff + 0.2 * tail - 0.12 * face;
    out.flow.set(
      p.x * 1.2 * ruff + p.x * 2 * face,
      -0.35 - 1.3 * leg - 0.5 * ruff - 0.25 * tail,
      -1 + 0.7 * leg,
    );
    out.width = lerp(0.00075, 0.0004, face);
  },
  dye(shade, p) {
    const saddle = smooth(Math.abs(p.z - 0.18), 0.16, 0.08) * smooth(p.y, 0.08, 0.16);
    shade.lerp(new THREE.Color("#5a5650"), saddle * 0.85);
    const grey = light(shade);
    shade.lerp(new THREE.Color(grey * 1.12, grey * 1.0, grey * 0.84), 0.75);
  },
};

const CORGI: CanineSpec = {
  file: "/models/corgi.glb",
  count: 420_000,
  size: 0.25,
  floor: 0.971,
  eyes: V(0.148, 0.613, 0.95),
  nose: V(0.013, 0.585, 1.167),
  iris: "#2b160a",
  eye: {
    radius: 0.075,
    sunk: 0.74,
    pupil: 0.56,
    gloss: 0.12,
    lids: { upper: 1.02, lower: 0.92, color: "#5c3018" },
  },
  lying: [0.57, 0.8],
  paws: { apart: 0.2, ahead: 0.3 },
  pant: 0.16,
  wag: 1,
  perk: 0.12,
  brush: [
    V(0, -0.06, -0.72),
    V(0, 0.08, -0.98),
    V(0, 0.32, -1.14),
    V(0, 0.58, -1.1),
    V(0, 0.74, -0.96),
  ],
  sheen: 0.4,
  rootShade: 0.72,
  bare(p, color) {
    if (p.z < 0.88 || p.y > lerp(0.46, 0.415, smooth(p.z, 0.98, 1.06)) || p.y < 0.2) return false;
    return light(color) < 0.09 || (color.r > color.g * 1.35 && color.b > color.g * 0.78);
  },
  groom(p, out, patch) {
    const leg = smooth(p.y, -0.42, -0.62);
    const head = smooth(p.z, 0.5, 0.66) * smooth(p.y, 0.12, 0.3);
    const ear = smooth(p.y, 0.72, 0.9) * smooth(Math.abs(p.x), 0.12, 0.2);
    const snout = smooth(p.z, 0.9, 1.0) * head;
    const cheek =
      head *
      (1 - ear) *
      (1 - snout) *
      smooth(Math.abs(p.x), 0.15, 0.27) *
      smooth(p.y, 0.66, 0.45);
    const bib = smooth(p.z, 0.3, 0.55) * (1 - head) * smooth(p.y, -0.5, -0.2);
    const pants = smooth(p.z, -0.62, -0.85) * (1 - leg);
    out.length = 0.02 + 0.006 * patch + 0.016 * bib + 0.012 * pants;
    out.length = lerp(out.length, 0.01, leg);
    out.length = lerp(out.length, 0.011 + 0.015 * cheek, head);
    out.length = lerp(out.length, 0.008, ear);
    out.length = lerp(out.length, 0.0056, snout);
    out.length = lerp(out.length, 0.005, smooth(p.y, -0.8, -0.88));
    out.lift = 0.34 + 0.16 * patch + 0.2 * cheek + 0.12 * bib + 0.14 * pants - 0.08 * snout;
    out.flow.set(
      p.x * (2 * head + 2.4 * cheek),
      -0.4 - 1.2 * leg - 0.5 * bib - 0.5 * cheek + 0.35 * head * (1 - cheek),
      -1 + 0.8 * leg + 0.3 * cheek,
    );
    out.flow.lerp(new THREE.Vector3(p.x * 0.6, 1, -0.2), ear);
    out.width = lerp(0.00034, 0.00018, head);
  },
  thick: (p) =>
    p.z < 0.35 || p.y < 0.12
      ? 1 + 1.4 * smooth(p.z, 0.3, 0.5)
      : 4 +
        10 *
          Math.max(
            smooth(p.z, 0.8, 0.92),
            smooth(Math.hypot(Math.abs(p.x) - 0.148, p.y - 0.613), 0.2, 0.1) *
              smooth(p.z, 0.7, 0.8),
          ),
  dye(shade, p) {
    const most = Math.max(shade.r, shade.g, shade.b, 1e-4);
    const lip = smooth(p.z, 1.0, 1.06) * smooth(p.y, 0.4, 0.43);
    const white = Math.max(lip, smooth((most - Math.min(shade.r, shade.g, shade.b)) / most, 0.64, 0.42));
    const bright = Math.max(lip, light(shade));
    const fox = FOX.clone().multiplyScalar(lerp(0.68, 1.2, smooth(bright, 0.03, 0.4)));
    shade.lerp(
      fox.lerp(CREAM.clone().multiplyScalar(lerp(0.8, 1, smooth(bright, 0.04, 0.45))), white),
      0.92,
    );
  },
};

export const CANINE_SPECS: Readonly<Record<"wolf" | "corgi", CanineSpec>> = {
  wolf: WOLF,
  corgi: CORGI,
};

export const WOLF_PACK_TONES = [
  { share: 0.6, tone: "#cdc8c3" },
  { share: 0.5, tone: "#fff0da" },
  { share: 0.5, tone: "#b4afaa" },
  { share: 0.5, tone: "#f2e2cc" },
] as const;

export const CANINE_ASSETS = [
  {
    id: "corgi-model",
    kind: "animal",
    origin: "edited",
    title: "Corgi",
    path: "/models/corgi.glb",
    license: "CC BY 4.0",
    author: "ofekyovel (rigged & puppy-reshaped via scripts/rig-canine.py)",
    source: "Sketchfab 559a1e8fe98f47dcaac30183d9b5a76f",
  },
  {
    id: "wolf-model",
    kind: "animal",
    origin: "edited",
    title: "Wolf",
    path: "/models/wolf.glb",
    license: "CC0 1.0",
    author: "Mint (gray-wolf, rigged via scripts/rig-canine.py)",
    source: "Mint gray-wolf",
  },
] as const;

const toPlan = (k: CanineSpec, p: THREE.Vector3, out: THREE.Vector3) =>
  out.set(p.x / k.size, p.y / k.size - k.floor, p.z / k.size);

const brushTailByCoat = new WeakMap<FurCoat, THREE.SkinnedMesh>();

export function growBrush(
  body: THREE.SkinnedMesh,
  rig: QuadrupedRig,
  kind: CanineSpec,
  seed: number,
  count = 46_000,
): FurCoat {
  const joints = [1, 2, 3, 4].map((i) => body.skeleton.bones.indexOf(rig.bone(`tail_0${i}`)));
  const line = new THREE.CatmullRomCurve3(
    kind.brush!.map((p) => V(p.x * kind.size, (p.y + kind.floor) * kind.size, p.z * kind.size)),
  );
  const tube = tapered(line, 32, 10, 0.055 * kind.size, roundTip(0.8));
  let material: THREE.MeshStandardMaterial | undefined;
  let tail: THREE.SkinnedMesh | undefined;
  try {
    const vertCount = tube.getAttribute("position").count;
    const index = new Uint16Array(vertCount * 4);
    const weight = new Float32Array(vertCount * 4);
    const uvAttr = tube.getAttribute("uv");
    for (let i = 0; i < vertCount; i++) {
      const along = uvAttr.getX(i) * 3;
      const low = Math.min(2, Math.floor(along));
      const j0 = Math.max(0, joints[low] ?? 0);
      const j1 = Math.max(0, joints[low + 1] ?? j0);
      index.set([j0, j1, 0, 0], i * 4);
      weight.set([1 - (along - low), along - low, 0, 0], i * 4);
    }
    tube.setAttribute("skinIndex", new THREE.BufferAttribute(index, 4));
    tube.setAttribute("skinWeight", new THREE.BufferAttribute(weight, 4));
    material = new THREE.MeshStandardMaterial({
      name: "Tail",
      color: FOX,
      roughness: 0.95,
    });
    tail = new THREE.SkinnedMesh(tube, material);
    tail.name = "Tail";
    tail.frustumCulled = false;
    tail.castShadow = tail.receiveShadow = true;
    (body.parent ?? rig.model).add(tail);
    tail.position.copy(body.position);
    tail.quaternion.copy(body.quaternion);
    tail.scale.copy(body.scale);
    tail.bind(body.skeleton, body.bindMatrix);
    const shade = new THREE.Color();
    const way = V(0, 0, 0);
    const coat = scatterFurCoat(tail, {
      name: "Tail fur",
      count,
      seed,
      segments: 5,
      minPixels: 0.9,
      sheen: kind.sheen,
      through: 0.5,
      rootShade: kind.rootShade,
      loose: 0.9,
      tuft({ at, normal, u }, out) {
        const patch = fbm(at.x * 40 + 3, at.y * 30 + at.z * 30, 3);
        line.getTangentAt(Math.min(1, u), way);
        out.flow.copy(way);
        out.length =
          (0.034 + 0.012 * patch) *
          lerp(0.75, 1.15, smooth(u, 0, 0.45)) *
          lerp(1, 0.8, smooth(u, 0.85, 1));
        out.lift = 0.62 + 0.15 * patch;
        out.width = 0.00034;
        out.stray = 0.9;
        const pale = Math.max(smooth(u, 0.74, 0.9), 0.75 * smooth(normal.z, -0.1, -0.7));
        out.tint = shade.copy(FOX).multiplyScalar(0.95 + 0.35 * patch).lerp(CREAM, pale);
        out.root = 0.85;
        out.tip = 1.2;
        return true;
      },
    });
    brushTailByCoat.set(coat, tail);
    return coat;
  } catch (err) {
    tail?.removeFromParent();
    tube.dispose();
    material?.dispose();
    throw err;
  }
}

export interface CastCanineOptions {
  count?: number;
  seed?: number;
  brushCount?: number;
  modelUrl?: string;
  loadModel?: ModelLoaderFn;
  createCanvas?: CreateCanvasFn;
}

function attachWetNoseShader(material: THREE.MeshStandardMaterial, kind: CanineSpec): () => void {
  const { x, y, z } = kind.nose;
  const e = kind.eyes;
  const cacheKey = [
    "ra-canine-wet-nose-v1",
    kind.size.toFixed(4),
    kind.floor.toFixed(4),
    x.toFixed(4),
    y.toFixed(4),
    z.toFixed(4),
    kind.eye.radius.toFixed(4),
    kind.eye.lids ? "lids" : "nolids",
  ].join("-");
  return attachMaterialShaderHook(
    material,
    "real-actor-canine-wet-nose",
    cacheKey,
    (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <common>",
        "#include <common>\nvarying float vNose;\nvarying float vSocket;\nvarying vec2 vBrow;",
      );
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      vec3 plan = position / ${kind.size.toFixed(4)} - vec3(0.0, ${kind.floor.toFixed(4)}, 0.0);
      vSocket = (1.0 - smoothstep(${(kind.eye.radius * 0.8).toFixed(4)}, ${(kind.eye.radius * 1.05).toFixed(4)}, length((vec3(abs(plan.x), plan.yz) - vec3(${e.x.toFixed(4)}, ${e.y.toFixed(4)}, ${e.z.toFixed(4)})) * vec3(1.0, 1.0, 0.8)))) * step(${(e.z - 0.2).toFixed(4)}, plan.z);
      vBrow.y = smoothstep(-0.007, 0.007, abs(plan.x) - mix(0.079, 0.042, smoothstep(0.56, 0.62, plan.y)));
      vBrow.x = ${kind.eye.lids ? `smoothstep(0.42, 0.46, plan.y) * smoothstep(0.07, 0.095, distance(plan, vec3(${[x, y, z].map((n) => n.toFixed(4)).join(", ")})))` : "0.0"} * (1.0 - smoothstep(${(kind.eye.radius * 2.1).toFixed(4)}, ${(kind.eye.radius * 2.8).toFixed(4)}, distance(vec2(abs(plan.x), plan.y), vec2(${e.x.toFixed(4)}, ${e.y.toFixed(4)})))) * step(${(e.z - 0.2).toFixed(4)}, plan.z);
      vNose = 1.0 - smoothstep(0.1, 0.15, distance(plan, vec3(${[x, y, z].map((n) => n.toFixed(4)).join(", ")})));`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <common>",
        "#include <common>\nvarying float vNose;\nvarying float vSocket;\nvarying vec2 vBrow;",
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
      float hide = smoothstep(0.012, 0.06, dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)));
      float tongue = smoothstep(1.35, 1.65, diffuseColor.r / max(diffuseColor.g, 0.002)) * smoothstep(0.75, 0.85, diffuseColor.b / max(diffuseColor.g, 0.002)) * smoothstep(0.05, 0.11, diffuseColor.r);
      roughnessFactor = mix(mix(0.6, 0.34, vNose), roughnessFactor, hide * (1.0 - tongue));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.26, 0.29) * (0.55 + 1.6 * diffuseColor.r), tongue * 0.75);
      diffuseColor.rgb = mix(diffuseColor.rgb, max(diffuseColor.rgb, mix(vec3(0.82, 0.74, 0.62), vec3(0.36, 0.17, 0.065), vBrow.y)), vBrow.x);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.028, 0.012, 0.006), vSocket * 0.9);`,
      );
    },
  );
}

const canineOwnerIds = new WeakMap<object, symbol>();
const canineSharedAssets = new WeakMap<object, Set<symbol>>();

function retainCanineAsset(asset: object, ownerA: symbol, ownerB: symbol): void {
  let owners = canineSharedAssets.get(asset);
  if (!owners) {
    owners = new Set([ownerA]);
    canineSharedAssets.set(asset, owners);
  }
  owners.add(ownerB);
}

function releaseCanineAsset(asset: object, ownerId: symbol): boolean {
  const owners = canineSharedAssets.get(asset);
  if (!owners) return true;
  owners.delete(ownerId);
  if (owners.size > 0) return false;
  canineSharedAssets.delete(asset);
  return true;
}

function disposeCanineActor(
  ownerId: symbol,
  root: THREE.Object3D,
  body: THREE.SkinnedMesh | undefined,
  coats: readonly FurCoat[],
  eyes: readonly (CanineEye & { catchlight: { value: number } })[],
  detachWetNose?: () => void,
  detachedMaterials?: readonly THREE.Material[],
): void {
  for (const c of coats) c.coat.dispose();
  if (detachWetNose) detachWetNose();
  else if (body?.material && !Array.isArray(body.material)) {
    stripMaterialShaderHook(body.material, "real-actor-canine-wet-nose");
  }

  const eyeTextures = new Set<THREE.Texture>();
  for (const { eye } of eyes) {
    const mat = eye.material as THREE.MeshPhysicalMaterial;
    stripMaterialShaderHook(mat, "real-actor-animal-eye-light");
    if (mat.map && !isPersistentTexture(mat.map)) eyeTextures.add(mat.map);
  }

  const skeletons = new Set<THREE.Skeleton>();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) {
      skeletons.add(obj.skeleton);
    }
    if (obj instanceof THREE.Mesh) {
      if (!isSharedGeometry(obj.geometry)) geometries.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && !isSharedMaterial(m)) materials.add(m);
      }
      if (obj.customDepthMaterial) {
        if (!isSharedMaterial(obj.customDepthMaterial)) materials.add(obj.customDepthMaterial);
        obj.customDepthMaterial = undefined as unknown as THREE.Material;
      }
      if (obj.customDistanceMaterial) {
        if (!isSharedMaterial(obj.customDistanceMaterial)) materials.add(obj.customDistanceMaterial);
        obj.customDistanceMaterial = undefined as unknown as THREE.Material;
      }
    }
  });
  if (detachedMaterials) {
    for (const m of detachedMaterials) {
      if (m && !isSharedMaterial(m)) materials.add(m);
    }
  }

  for (const skel of skeletons) skel.dispose();
  for (const tex of eyeTextures) {
    if (releaseCanineAsset(tex, ownerId)) {
      closeUnsharedBitmap(tex.source);
      tex.dispose();
    }
  }
  for (const geo of geometries) {
    if (releaseCanineAsset(geo, ownerId)) disposeGeometryPreservingShared(geo);
  }
  for (const mat of materials) {
    if (releaseCanineAsset(mat, ownerId)) mat.dispose();
  }
  releaseCloneOwnership(root);
  root.removeFromParent();
}

export async function castCanine(
  name: string,
  which: keyof typeof CANINE_SPECS,
  o: CastCanineOptions = {},
) {
  const kind = CANINE_SPECS[which];
  const model = await loadGltfAsset(o.modelUrl ?? kind.file, name, o.loadModel);
  const externalSharedRoot = Boolean(
    o.loadModel && (model.userData?.shared || model.userData?.cached),
  );
  if (externalSharedRoot) {
    markSharedCacheAssets(model);
  }
  const rawModelTextures =
    o.loadModel && !externalSharedRoot ? collectUnsharedModelTextures(model) : undefined;
  const ownerId = Symbol(`canine:${name}`);
  let rig: QuadrupedRig | undefined;
  let body: THREE.SkinnedMesh | undefined;
  let brushTail: THREE.SkinnedMesh | undefined;
  let detachWetNose: (() => void) | undefined;
  const coats: FurCoat[] = [];
  const eyes: (CanineEye & { catchlight: { value: number } })[] = [];
  const clonedMaterials: {
    mesh: THREE.SkinnedMesh;
    orig: THREE.Material;
    cloned: THREE.Material;
  }[] = [];
  try {
    rig = createQuadrupedRig(name, model, {
      rename: (n) => n.replace(/([a-z])([LR])$/, "$1.$2"),
    });
    body = (model.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[])[0];
    if (!body) throw new Error(`castCanine: ${name} model has no SkinnedMesh`);
    body.frustumCulled = false;
    body.castShadow = body.receiveShadow = true;
    const origMaterial = body.material as THREE.MeshStandardMaterial;
    const shouldClone = Boolean(o.loadModel || isSharedMaterial(origMaterial));
    const material = shouldClone ? origMaterial.clone() : origMaterial;
    if (shouldClone) {
      stripSharedUserData(material);
      clonedMaterials.push({ mesh: body, orig: origMaterial, cloned: material });
    }
    material.metalness = 0;
    material.metalnessMap = null;
    material.roughness = 0.9;
    material.normalScale.setScalar(0.25);
    if (which === "wolf") material.color.set("#b9a992");
    body.material = material;
    detachWetNose = attachWetNoseShader(material, kind);

    const p = V(0, 0, 0);
    const shade = new THREE.Color();
    const coat = scatterFurCoat(body, {
      name: `${name} fur`,
      count: o.count ?? kind.count,
      seed: o.seed ?? 3,
      segments: 4,
      minPixels: 0.9,
      sheen: kind.sheen,
      through: 0.45,
      rootShade: kind.rootShade,
      loose: 0.6,
      density: (at) => kind.thick?.(toPlan(kind, at, p)) ?? 1,
      tuft({ at, color }, out) {
        toPlan(kind, at, p);
        const eye = Math.hypot(
          Math.abs(p.x) - kind.eyes.x,
          p.y - kind.eyes.y,
          (p.z - kind.eyes.z) * 0.5,
        );
        if (
          eye < kind.eye.radius * (kind.eye.lids ? 0.74 : 0.95) ||
          p.distanceTo(kind.nose) < 0.055 ||
          p.y + kind.floor < 0.018 ||
          kind.bare?.(p, color)
        ) {
          return false;
        }
        const patch = fbm(p.x * 7 + 3, p.z * 6 + p.y * 5, 3);
        kind.groom(p, out, patch);
        const away = smooth(eye, kind.eye.radius * 1.7, kind.eye.radius * 0.9);
        out.flow.lerp(
          V(p.x - Math.sign(p.x) * kind.eyes.x, p.y - kind.eyes.y, -kind.eye.radius * 0.3).multiplyScalar(
            1.4 / kind.eye.radius,
          ),
          away,
        );
        out.length *= lerp(0.62, 1, smooth(eye, kind.eye.radius * 1.1, kind.eye.radius * 1.1 + 0.08));
        kind.dye(shade.copy(color), p);
        out.tint = shade.multiplyScalar(0.85 + 0.3 * patch);
        out.root = 0.85;
        out.tip = which === "wolf" ? 1.12 : 1.22;
        return true;
      },
    });
    coats.push(coat);

    const at = body.geometry.getAttribute("position");
    const normal = body.geometry.getAttribute("normal");
    for (const side of [1, -1]) {
      const spot = V(0, 0, 0);
      const out = V(0, 0, 0);
      let sum = 0;
      if (at) {
        for (let i = 0; i < at.count; i++) {
          toPlan(kind, p.fromBufferAttribute(at, i), p);
          const d = Math.hypot(p.x - side * kind.eyes.x, p.y - kind.eyes.y);
          const w = p.z > kind.eyes.z - 0.14 ? Math.exp(-((d / 0.018) ** 2)) : 0;
          if (w < 1e-3) continue;
          sum += w;
          spot.addScaledVector(p.fromBufferAttribute(at, i), w);
          if (normal) out.addScaledVector(p.fromBufferAttribute(normal, i), w);
        }
      }
      if (sum > 0) {
        spot.divideScalar(sum);
        if (out.lengthSq() > 1e-12) out.normalize();
        else out.set(0, 0, 1);
      } else {
        spot.set(side * kind.eyes.x * kind.size, (kind.eyes.y + kind.floor) * kind.size, kind.eyes.z * kind.size);
        out.set(0, 0, 1);
      }
      const { eye, catchlight } = createEyeball(kind.eye.radius * kind.size, kind.iris, {
        pupil: kind.eye.pupil,
        gloss: kind.eye.gloss,
        createCanvas: o.createCanvas,
      });
      const eyeEntry: CanineEye & { catchlight: { value: number } } = {
        eye,
        lids: undefined,
        catchlight,
      };
      eyes.push(eyeEntry);
      eye.position.copy(spot).addScaledVector(out, -kind.eye.radius * kind.size * kind.eye.sunk);
      eye.lookAt(eye.position.clone().addScaledVector(out, 1).add(V(0, 0, 1.5)));
      model.add(eye);
      const lids =
        kind.eye.lids &&
        createAnimalEyelids(kind.eye.radius * kind.size, kind.eye.lids.color, kind.eye.lids);
      if (lids) {
        eyeEntry.lids = lids;
        eye.add(lids.group);
      }
      rig.bone("head").attach(eye);
    }

    if (kind.brush) {
      const brushCoat = growBrush(body, rig, kind, 19, o.brushCount);
      coats.push(brushCoat);
      brushTail = brushTailByCoat.get(brushCoat);
    }

    if (rawModelTextures) {
      attachOwnedTexturesOwnership(model, rawModelTextures);
    }
    const detachedMaterials = clonedMaterials.map((entry) => entry.orig);
    const finalRig = rig;
    const finalBody = body;
    const finalDetach = detachWetNose;
    let disposed = false;
    const canine = Object.assign(finalRig, {
      eyes,
      coats,
      kind,
      body: finalBody,
      dispose() {
        if (disposed) return;
        disposed = true;
        disposeCanineActor(
          ownerId,
          finalRig.root,
          finalBody,
          coats,
          eyes,
          finalDetach,
          detachedMaterials,
        );
      },
    });
    canineOwnerIds.set(canine, ownerId);
    return canine;
  } catch (err) {
    if (!o.loadModel) {
      disposeCanineActor(ownerId, rig?.root ?? model, body, coats, eyes, detachWetNose);
    } else {
      for (const c of coats) c.coat.dispose();
      if (brushTail) {
        brushTail.removeFromParent();
        brushTail.geometry.dispose();
        const mats = Array.isArray(brushTail.material) ? brushTail.material : [brushTail.material];
        for (const m of mats) m.dispose();
      }
      detachWetNose?.();
      for (const { mesh, orig, cloned } of clonedMaterials) {
        if (mesh.material === cloned) mesh.material = orig;
        cloned.dispose();
      }
      const lidGeos = new Set<THREE.BufferGeometry>();
      const lidMats = new Set<THREE.Material>();
      for (const { eye, lids } of eyes) {
        eye.removeFromParent();
        const mat = eye.material as THREE.MeshPhysicalMaterial;
        stripMaterialShaderHook(mat, "real-actor-animal-eye-light");
        if (mat.map && !isPersistentTexture(mat.map)) {
          closeUnsharedBitmap(mat.map.source);
          mat.map.dispose();
        }
        mat.dispose();
        eye.geometry.dispose();
        if (lids) {
          lids.group.traverse((obj) => {
            if (!(obj instanceof THREE.Mesh)) return;
            lidGeos.add(obj.geometry);
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) lidMats.add(m);
          });
          lids.group.removeFromParent();
        }
      }
      for (const g of lidGeos) g.dispose();
      for (const m of lidMats) m.dispose();
    }
    throw err;
  }
}

export type Canine = Awaited<ReturnType<typeof castCanine>>;

function bindEyeCatchlight(
  eye: THREE.Mesh,
  initialValue: number,
): { value: number } {
  const catchlight = { value: initialValue };
  const mat = (eye.material as THREE.Material).clone();
  stripSharedUserData(mat);
  stripMaterialShaderHook(mat, "real-actor-animal-eye-light");
  attachMaterialShaderHook(mat, "real-actor-animal-eye-light", "ra-animal-eyeball-v1", (shader) => {
    shader.uniforms.uCatch = catchlight;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform float uCatch;",
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.94, 0.86) * 2.4 * uCatch * smoothstep(0.968, 0.992, dot(reflect(-normalize(vViewPosition), normal), normalize(vec3(0.28, 0.46, 0.84))));",
    );
  });
  eye.material = mat;
  eye.userData.catchlight = catchlight;
  return catchlight;
}

export function twinCanine(
  name: string,
  like: Canine,
  share = 1,
  tone = "#ffffff",
): Canine {
  const rename = (n: string) => n.replace(/([a-z])([LR])$/, "$1.$2");
  like.play([]);
  const model = clone(like.model);
  shareCloneOwnership(like.model, model);
  const ownedMaterials: THREE.Material[] = [];
  const coats: FurCoat[] = [];
  const eyes: (CanineEye & { catchlight: { value: number } })[] = [];
  try {
    dedupActorSkeletons(model);
    const rig = createQuadrupedRig(name, model, { rename });
    const skins = model.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[];
    const body = skins.find((m) => m.geometry === like.body.geometry);
    if (!body) throw new Error(`twinCanine: ${name} twin has no matching body mesh`);
    const toned = (from: THREE.Material) => {
      const own = from.clone() as THREE.MeshStandardMaterial;
      stripSharedUserData(own);
      own.color.multiply(new THREE.Color(tone));
      ownedMaterials.push(own);
      return own;
    };
    body.material = toned(like.body.material as THREE.Material);
    for (const coat of like.coats) {
      const twin = skins.find((m) => m.geometry === coat.geometry);
      if (!twin) throw new Error(`twinCanine: ${name} twin has no matching fur coat mesh`);
      coats.push(cloneFurCoat(coat, twin, { share, tone }));
    }
    const likeCoatSet = new Set<THREE.Object3D>(like.coats);
    const likeTail = like.model
      .getObjectsByProperty("isSkinnedMesh", true)
      .find((m): m is THREE.SkinnedMesh => m.name === "Tail" && !likeCoatSet.has(m));
    if (likeTail) {
      const twinTail = skins.find((m) => m.geometry === likeTail.geometry && m.name === "Tail");
      if (twinTail && !Array.isArray(twinTail.material)) {
        twinTail.material = toned(twinTail.material);
      }
    }

    const head = rig.bone("head");
    const clonedEyeMeshes: THREE.Mesh[] = [];
    head.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name === "Eye") clonedEyeMeshes.push(obj);
    });
    for (let idx = 0; idx < clonedEyeMeshes.length; idx++) {
      const eye = clonedEyeMeshes[idx]!;
      const catchlight = bindEyeCatchlight(eye, like.eyes[idx]?.catchlight.value ?? 0);
      const lidGroup = eye.children.find(
        (c): c is THREE.Group => c instanceof THREE.Group && c.name === "Eyelids" && c.children.length >= 2,
      );
      const open = like.kind.eye.lids;
      const lids =
        lidGroup && open
          ? {
              group: lidGroup,
              set(blink: number) {
                lidGroup.children[0]!.rotation.x = THREE.MathUtils.lerp(-open.upper, 0.42, blink);
                lidGroup.children[1]!.rotation.x =
                  Math.PI + THREE.MathUtils.lerp(open.lower, -0.4, blink);
              },
            }
          : undefined;
      eyes.push({ eye, lids, catchlight });
      if (lids) lids.set(0);
    }

    const ownerId = Symbol(`canine:${name}`);
    const likeOwnerId = canineOwnerIds.get(like);
    if (likeOwnerId) {
      const likeGeos = new Set<THREE.BufferGeometry>();
      const likeMats = new Set<THREE.Material>();
      const likeEyeTexs = new Set<THREE.Texture>();
      like.root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || likeCoatSet.has(obj)) return;
        if (!isSharedGeometry(obj.geometry)) likeGeos.add(obj.geometry);
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !isSharedMaterial(m)) likeMats.add(m);
        }
      });
      for (const { eye } of like.eyes) {
        const m = eye.material as THREE.MeshPhysicalMaterial;
        if (m.map && !isPersistentTexture(m.map)) likeEyeTexs.add(m.map);
      }
      const twinCoatSet = new Set<THREE.Object3D>(coats);
      rig.root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || twinCoatSet.has(obj)) return;
        if (likeGeos.has(obj.geometry)) retainCanineAsset(obj.geometry, likeOwnerId, ownerId);
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && likeMats.has(m)) retainCanineAsset(m, likeOwnerId, ownerId);
        }
      });
      for (const { eye } of eyes) {
        const m = eye.material as THREE.MeshPhysicalMaterial;
        if (m.map && likeEyeTexs.has(m.map)) retainCanineAsset(m.map, likeOwnerId, ownerId);
      }
    }

    let disposed = false;
    const twinCanineObj = Object.assign(rig, {
      eyes,
      coats,
      kind: like.kind,
      body,
      dispose() {
        if (disposed) return;
        disposed = true;
        disposeCanineActor(ownerId, rig.root, body, coats, eyes);
      },
    });
    canineOwnerIds.set(twinCanineObj, ownerId);
    return twinCanineObj;
  } catch (err) {
    for (const c of coats) c.coat.dispose();
    for (const m of ownedMaterials) {
      stripMaterialShaderHook(m, "real-actor-canine-wet-nose");
      m.dispose();
    }
    for (const { eye } of eyes) {
      const m = eye.material as THREE.Material;
      stripMaterialShaderHook(m, "real-actor-animal-eye-light");
      m.dispose();
    }
    const skeletons = new Set<THREE.Skeleton>();
    model.traverse((obj) => {
      if (obj instanceof THREE.SkinnedMesh && obj.skeleton) skeletons.add(obj.skeleton);
    });
    for (const skel of skeletons) skel.dispose();
    releaseCloneOwnership(model);
    model.removeFromParent();
    throw err;
  }
}

export type CorgiActionName =
  | "happy"
  | "wag"
  | "eyeContact"
  | "wiggle"
  | "pant"
  | "wavePaws"
  | "jumpToLap"
  | "sit"
  | "lie"
  | "walk";

export interface CanineActionOptions {
  at?: readonly [x: number, y: number, z: number];
  yaw?: number;
  look?: { at: THREE.Vector3; weight: number };
  speed?: number;
  from?: readonly [x: number, y: number, z: number];
  to?: readonly [x: number, y: number, z: number];
  progress?: number;
  settled?: number;
}

export function corgiAction(
  action: CorgiActionName,
  t: number,
  opts: CanineActionOptions = {},
): CaninePose {
  const at = opts.at ?? [0, 0, 0];
  const yaw = opts.yaw ?? 0;
  switch (action) {
    case "happy":
      return {
        at,
        yaw,
        lie: 1,
        arch: [0.1 * Math.sin(t * 15 + 0.9)],
        breath: t * 1.6,
        pant: { phase: 3.1 * t + 0.12 * Math.sin(t * 2.3), depth: 0.6 },
        look: opts.look,
        jaw: 1.1 + 0.06 * Math.sin(t * 11),
        ears: 0.55,
        tail: [Math.sin(t * 15), 0.85],
      };
    case "wag":
      return {
        at,
        yaw,
        lie: 1,
        arch: [0.1 * Math.sin(t * 15 + 0.9)],
        breath: t * 1.6,
        look: opts.look,
        jaw: 0.3,
        ears: 0.25,
        tail: [0.8 * Math.sin(t * 15), 0.79],
      };
    case "eyeContact":
      return {
        at,
        yaw,
        lie: 1,
        breath: t * 1.6,
        pant: { phase: 3.1 * t, depth: 0.35 },
        look: opts.look ?? { at: new THREE.Vector3(at[0], at[1] + 0.9, at[2] + 1.4), weight: 0.85 },
        jaw: 0.5,
        ears: 0.35,
        tail: [0.6 * Math.sin(t * 12), 0.65],
      };
    case "wiggle":
      return {
        at,
        yaw,
        lie: 0.4,
        arch: [0.22 * Math.sin(t * 14), 0.05],
        head: [0, 0.08 * Math.sin(t * 7), 0.12 * Math.sin(t * 14)],
        pant: { phase: 3.3 * t, depth: 0.7 },
        look: opts.look,
        jaw: 0.9,
        ears: [0.4 + 0.3 * Math.sin(t * 9), 0.4 - 0.3 * Math.sin(t * 9)],
        tail: [1.1 * Math.sin(t * 17), 0.8],
      };
    case "pant":
      return {
        at,
        yaw,
        lie: 1,
        breath: t * 1.6,
        pant: { phase: 3.3 * t + 0.12 * Math.sin(t * 2.7), depth: 0.85 },
        look: opts.look,
        jaw: 1.2,
        ears: 0.3,
        tail: [0.4 * Math.sin(t * 10), 0.5],
      };
    case "wavePaws": {
      const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const left = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      const center = new THREE.Vector3(at[0], at[1], at[2]);
      const pawL = center
        .clone()
        .addScaledVector(forward, 0.14)
        .addScaledVector(left, 0.05)
        .add(new THREE.Vector3(0, 0.22 + 0.035 * Math.sin(t * 10), 0));
      const pawR = center
        .clone()
        .addScaledVector(forward, 0.14)
        .addScaledVector(left, -0.05)
        .add(new THREE.Vector3(0, 0.22 - 0.035 * Math.sin(t * 10), 0));
      return {
        at,
        yaw,
        sit: 0.95,
        breath: t * 1.6,
        pant: { phase: 3.2 * t, depth: 0.6 },
        look: opts.look,
        jaw: 0.9,
        ears: 0.65,
        tail: [0.9 * Math.sin(t * 15), 0.75],
        paws: { FL: [pawL, 1], FR: [pawR, 1] },
      };
    }
    case "jumpToLap": {
      const fly = THREE.MathUtils.clamp(opts.progress ?? t, 0, 1);
      const from = opts.from ?? at;
      const to = opts.to ?? [at[0], at[1] + 0.45, at[2] + 0.5];
      const pos: [number, number, number] = [
        lerp(from[0], to[0], fly),
        lerp(from[1], to[1], fly) + 0.5 * fly * (1 - fly),
        lerp(from[2], to[2], fly),
      ];
      return {
        at: pos,
        yaw,
        pitch:
          -0.5 *
          Math.cos(Math.PI * fly) *
          smooth(fly, 0, 0.12) *
          (1 - smooth(fly, 0.88, 1)),
        leap: Math.sin(Math.PI * fly),
        look: opts.look,
        jaw: 0.7,
        ears: 0.75,
        tail: [0.15 * Math.sin(t * 12), -0.5],
      };
    }
    case "sit":
      return {
        at,
        yaw,
        sit: 1,
        breath: t * 1.5,
        look: opts.look,
        jaw: 0.35,
        ears: 0.35,
        tail: [0.5 * Math.sin(t * 11), 0.45],
      };
    case "lie":
      return {
        at,
        yaw,
        lie: 1,
        breath: t * 1.6,
        look: opts.look,
        jaw: 0.2,
        ears: 0.2,
        tail: [0.3 * Math.sin(t * 8), 0.3],
      };
    case "walk":
      return {
        at,
        yaw,
        walked: t * (opts.speed ?? 0.65),
        settled: opts.settled,
        breath: t * 1.8,
        look: opts.look,
        jaw: 0.4,
        ears: 0.3,
        tail: [0.7 * Math.sin(t * 12), 0.7],
      };
  }
}

export type WolfActionName =
  | "raiseHead"
  | "sit"
  | "lie"
  | "walk"
  | "lowerHead"
  | "petted"
  | "nuzzle";

export function wolfAction(
  action: WolfActionName,
  t: number,
  opts: CanineActionOptions = {},
): CaninePose {
  const at = opts.at ?? [0, 0, 0];
  const yaw = opts.yaw ?? 0;
  switch (action) {
    case "raiseHead":
      return {
        at,
        yaw,
        neck: [-0.75, 0],
        head: [-0.55, 0, 0.04 * Math.sin(t * 5)],
        look: opts.look,
        jaw: 0.75 + 0.05 * Math.sin(t * 23),
        ears: 0.7,
        tail: [0.1 * Math.sin(t * 2), -0.35],
      };
    case "sit":
      return {
        at,
        yaw,
        sit: 1,
        breath: t * 1.4,
        look: opts.look,
        ears: 0.25,
        tail: [0.2 * Math.sin(t * 3), -0.2],
      };
    case "lie":
      return {
        at,
        yaw,
        lie: 1,
        breath: t * 1.4,
        look: opts.look,
        ears: 0.2,
        tail: [0.25 * Math.sin(t * 5), -0.2],
      };
    case "walk":
      return {
        at,
        yaw,
        walked: t * (opts.speed ?? 0.6),
        settled: opts.settled,
        neck: [0.15, 0],
        breath: t * 1.5,
        look: opts.look,
        ears: 0.15,
        tail: [0.22 * Math.sin(t * 3.2), -0.3],
      };
    case "lowerHead":
      return {
        at,
        yaw,
        walked: t * (opts.speed ?? 0.3),
        settled: opts.settled,
        neck: [0.95, 0.18 * Math.sin(t * 2.7)],
        head: [0.12 + 0.07 * Math.sin(t * 9), 0.14 * Math.sin(t * 3.3), 0],
        look: opts.look,
        ears: 0.12,
        tail: [0.3 * Math.sin(t * 4), -0.1],
      };
    case "petted": {
      const stroke = t * 3.6;
      const back = 0.5 - 0.5 * Math.cos(stroke);
      const nudge = Math.sin(stroke - 0.5);
      return {
        at,
        yaw,
        lie: 1,
        breath: t * 1.4,
        look: opts.look,
        head: [-0.05 - 0.05 * nudge, 0.05 * nudge, 0.16 + 0.1 * Math.sin(t * 2.2)],
        jaw: 0.5 + 0.12 * Math.sin(t * 9),
        ears: 0.45 + 0.35 * back,
        blink: 0.35 + 0.4 * smooth(back, 0.3, 0.9),
        tail: [0.75 * Math.sin(t * 9), 0.1],
      };
    }
    case "nuzzle":
      return {
        at,
        yaw,
        settled: opts.settled ?? 1,
        neck: [0.5, 0.08 * Math.sin(t * 5)],
        head: [0.12 * Math.sin(t * 6), 0, -0.25],
        look: opts.look,
        ears: 0.3,
        tail: [0.35 * Math.sin(t * 6), 0.05],
      };
  }
}
