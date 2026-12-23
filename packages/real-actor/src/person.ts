import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { applyFabricWeave } from "./actor-fx";
import { applyRealisticEyes, disposeRealisticEyesHandle } from "./eyes";
import {
  applyRealisticHair,
  configureHairTransparency,
  groomHair,
  mattePaintedHair,
  type HairTransparencyMode,
} from "./hair";
import { type BoneNames, retargetClip } from "./retarget";
import {
  applyFaceGloss,
  applyRealisticSkin,
  closeUnsharedBitmap,
  copySkinCurvatureMeta,
  createDefaultCanvas,
  disposeSupersededOwnedTexture,
  getCanvasDrawableImage,
  isManuallySharedTextureSource,
  isOwnedCanvasTexture,
  isPersistentTexture,
  isTextureSourceRetained,
  markOwnedCanvasTexture,
  markSharedTextureSource,
  releaseTextureSourceConsumer,
  retainTextureSourceConsumer,
  unmarkSharedTextureSource,
} from "./skin";

declare global {
  var __gohansKtx2Loader: KTX2Loader | undefined;
}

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

const motionForCache = new WeakMap<
  THREE.AnimationClip,
  WeakMap<THREE.Object3D, Map<string, THREE.AnimationClip>>
>();

function rigPoseSignature(
  root: THREE.Object3D,
  boneNames: readonly string[],
  hipsName?: string,
): string {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const rootQuatInv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const parts: string[] = [];
  const f = (n: number) => (Math.abs(n) < 1e-5 ? "0" : n.toFixed(4));
  if (hipsName) {
    const hips = root.getObjectByName(hipsName);
    if (hips?.parent) {
      const m = new THREE.Matrix4().multiplyMatrices(rootInv, hips.parent.matrixWorld);
      parts.push(`hp:${m.elements.map(f).join(",")}`);
    }
  }
  for (const name of boneNames) {
    const o = root.getObjectByName(name);
    if (!o) {
      parts.push("-");
      continue;
    }
    o.getWorldPosition(pos).applyMatrix4(rootInv);
    o.getWorldQuaternion(quat).premultiply(rootQuatInv);
    if (quat.w < 0) quat.set(-quat.x, -quat.y, -quat.z, -quat.w);
    parts.push(
      `${f(pos.x)},${f(pos.y)},${f(pos.z)}|${f(quat.x)},${f(quat.y)},${f(quat.z)},${f(quat.w)}`,
    );
  }
  return parts.join(";");
}

export function motionFor(
  person: THREE.Object3D,
  clip: THREE.AnimationClip,
  source: THREE.Object3D,
  rig: MotionRig = motionRigOf(source),
  fps = 30,
): THREE.AnimationClip {
  const { names, hips, legs, align } = RIGS[rig];
  const srcKeys = Object.keys(names);
  const dstKeys = Object.values(names);
  const sig = `${rig}|${fps}|S[${rigPoseSignature(source, srcKeys, hips)}]|D[${rigPoseSignature(person, dstKeys, names[hips])}]`;

  let bySource = motionForCache.get(clip);
  if (!bySource) {
    bySource = new WeakMap();
    motionForCache.set(clip, bySource);
  }
  let bySig = bySource.get(source);
  if (!bySig) {
    bySig = new Map();
    bySource.set(source, bySig);
  }
  const cached = bySig.get(sig);
  if (cached) return cached.clone();

  const retargeted = retargetClip(clip, source, person, names, { fps, hips, legs, align });
  bySig.set(sig, retargeted);
  return retargeted.clone();
}

const CUTOUT = new Set(["Hair", "Eyebrows", "Eyelashes"]);
const FACE_PARTS = new Set([...CUTOUT, "Eyes", "Teeth", "Tongue"]);
const ROCKETBOX_GROOM = {
  pattern: /_opacity$/,
  alphaTest: 0.45,
  specularIntensity: 0.06,
  envMapIntensity: 1,
  levelNormals: true,
};

export interface PersonRealismOptions {
  skin?: boolean;
  eyes?: boolean;
  hair?: boolean;
  fabric?: boolean;
  paintedHair?: boolean;
  groomHair?: boolean;
}

export interface PersonLook {
  mannequin?: boolean;
  mannequinColor?: THREE.ColorRepresentation;
  hair?: THREE.ColorRepresentation;
  dye?: Record<string, THREE.ColorRepresentation>;
  cutoutMode?: HairTransparencyMode;
  realism?: boolean | PersonRealismOptions;
  maxTextureSize?: number;
  leanFace?: boolean;
  eagerMorphs?: boolean;
  faceGloss?: boolean;
  dedupTextures?: boolean;
}

const TEXTURE_DATA_SLOTS = new Set([
  "aoMap",
  "roughnessMap",
  "metalnessMap",
  "specularIntensityMap",
]);
const shrunkSources = new WeakSet<THREE.Texture["source"]>();
const sharedTextureSources = new Map<string, THREE.Texture["source"]>();
const deferredSharedBitmapCloses = new WeakSet<THREE.Texture["source"]>();

export function clearSharedPersonTextures(keyPrefix?: string): number {
  let cleared = 0;
  if (keyPrefix === undefined) {
    const removedSources = new Set(sharedTextureSources.values());
    cleared = sharedTextureSources.size;
    sharedTextureSources.clear();
    for (const source of removedSources) {
      unmarkSharedTextureSource(source, sharedTextureSources);
      if (!hasSharedPersonTextureSource(source) && deferredSharedBitmapCloses.delete(source)) {
        closeUnsharedBitmap(source);
      }
    }
    return cleared;
  }
  const prefix = `${keyPrefix}|`;
  const removedSources = new Set<THREE.Texture["source"]>();
  for (const [key, source] of sharedTextureSources.entries()) {
    if (key.startsWith(prefix)) {
      sharedTextureSources.delete(key);
      removedSources.add(source);
      cleared++;
    }
  }
  if (removedSources.size > 0) {
    const remaining = new Set(sharedTextureSources.values());
    for (const source of removedSources) {
      if (!remaining.has(source)) {
        unmarkSharedTextureSource(source, sharedTextureSources);
        if (!hasSharedPersonTextureSource(source) && deferredSharedBitmapCloses.delete(source)) {
          closeUnsharedBitmap(source);
        }
      }
    }
  }
  return cleared;
}

export function hasSharedPersonTextureSource(source: THREE.Texture["source"]): boolean {
  for (const s of sharedTextureSources.values()) {
    if (s === source) return true;
  }
  return false;
}

function createResizeCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  return null;
}

const opaqueAlphaCache = new WeakMap<THREE.Texture["source"], boolean>();

function isConstantOpaqueAlphaTexture(texture: THREE.Texture): boolean {
  if (
    texture instanceof THREE.CompressedTexture ||
    Boolean((texture as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture)
  ) {
    return false;
  }
  const cached = opaqueAlphaCache.get(texture.source);
  if (cached !== undefined) return cached;

  if (texture.format === THREE.RGBFormat) {
    opaqueAlphaCache.set(texture.source, true);
    return true;
  }

  const raw = texture.image as
    | { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray }
    | null
    | undefined;
  if (raw && (raw.data instanceof Uint8Array || raw.data instanceof Uint8ClampedArray)) {
    const w = raw.width ?? 0;
    const h = raw.height ?? 0;
    if (w <= 0 || h <= 0 || raw.data.length < w * h * 4) return false;
    let allOpaque = true;
    for (let i = 3; i < raw.data.length; i += 4) {
      if (raw.data[i] !== 255) {
        allOpaque = false;
        break;
      }
    }
    opaqueAlphaCache.set(texture.source, allOpaque);
    return allOpaque;
  }

  const image = getCanvasDrawableImage(texture);
  if (!image) return false;
  const canvas = createDefaultCanvas(image.width, image.height);
  if (!canvas) return false;
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  try {
    ctx.drawImage(image, 0, 0);
  } catch {
    return false;
  }
  const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
  let allOpaque = true;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] !== 255) {
      allOpaque = false;
      break;
    }
  }
  opaqueAlphaCache.set(texture.source, allOpaque);
  return allOpaque;
}

export function collectPersonTextures(
  root: THREE.Object3D,
  extraMaterials?: Iterable<THREE.Material>,
): Set<THREE.Texture> {
  const used = new Set<THREE.Texture>();
  const scanMat = (m: THREE.Material | null | undefined) => {
    if (!m) return;
    for (const val of Object.values(m as unknown as Record<string, unknown>)) {
      if (val instanceof THREE.Texture) used.add(val);
    }
  };
  const scanMesh = (obj: THREE.Object3D) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) scanMat(m);
    scanMat(obj.customDepthMaterial);
    scanMat(obj.customDistanceMaterial);
  };
  if (root instanceof THREE.Mesh && root.children.length === 0) scanMesh(root);
  else root.traverse(scanMesh);
  if (extraMaterials) {
    for (const m of extraMaterials) {
      if (isSharedMaterial(m)) scanMat(m);
    }
  }
  return used;
}

export function collectUnsharedModelTextures(root: THREE.Object3D): Set<THREE.Texture> {
  const owned = new Set<THREE.Texture>();
  const shared = new Set<THREE.Texture>();
  const scanMat = (m: THREE.Material | null | undefined) => {
    if (!m) return;
    const target = isSharedMaterial(m) ? shared : owned;
    for (const val of Object.values(m as unknown as Record<string, unknown>)) {
      if (val instanceof THREE.Texture) target.add(val);
    }
  };
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) scanMat(m);
    scanMat(obj.customDepthMaterial);
    scanMat(obj.customDistanceMaterial);
  });
  for (const tex of shared) owned.delete(tex);
  return owned;
}

export function disposeDroppedPersonTextures(
  dropped: Iterable<THREE.Texture>,
  stillUsed: ReadonlySet<THREE.Texture>,
  activeRoot?: THREE.Object3D,
): number {
  const candidates = dropped instanceof Set ? dropped : new Set(dropped);
  if (candidates.size === 0) return 0;
  const stillUsedSources = new Set<THREE.Texture["source"]>();
  for (const tex of stillUsed) stillUsedSources.add(tex.source);
  const closedSources = new Set<THREE.Texture["source"]>();
  let disposed = 0;
  for (const tex of candidates) {
    if (stillUsed.has(tex) || isPersistentTexture(tex) || isSharedCacheTexture(tex)) continue;
    if (isOwnedCanvasTexture(tex)) {
      if (disposeSupersededOwnedTexture(tex, activeRoot)) disposed++;
      continue;
    }
    const src = tex.source;
    if (isManuallySharedTextureSource(src)) continue;
    untrackLoadPersonTexture(tex);
    if (!stillUsedSources.has(src)) {
      if (hasSharedPersonTextureSource(src)) {
        deferredSharedBitmapCloses.add(src);
      } else if (!isTextureSourceRetained(src) && !closedSources.has(src)) {
        closeUnsharedBitmap(src);
        closedSources.add(src);
      }
    }
    tex.dispose();
    disposed++;
  }
  return disposed;
}

export function stripOpaqueSpecularMap(root: THREE.Object3D): number {
  const { materials, bindings, clonedMap } = isolateSharedMaterials(
    root,
    (_mesh, mat): mat is THREE.MeshPhysicalMaterial =>
      mat instanceof THREE.MeshPhysicalMaterial &&
      mat.specularIntensityMap !== null &&
      isConstantOpaqueAlphaTexture(mat.specularIntensityMap),
    { inPlace: true },
  );
  const candidates = new Set<THREE.Texture>();
  let stripped = 0;
  for (const mat of materials) {
    if (!mat.specularIntensityMap) continue;
    candidates.add(mat.specularIntensityMap);
    mat.specularIntensityMap = null;
    mat.needsUpdate = true;
    stripped++;
  }
  if (candidates.size > 0) {
    const stillUsed = new Set<THREE.Texture>();
    const scanMat = (m: THREE.Material | null | undefined) => {
      if (!m) return;
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture) stillUsed.add(val);
      }
    };
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) scanMat(m);
      scanMat(obj.customDepthMaterial);
      scanMat(obj.customDistanceMaterial);
    });
    for (const orig of clonedMap.keys()) scanMat(orig);
    for (const b of bindings) scanMat(b.orig);
    disposeDroppedPersonTextures(candidates, stillUsed, root);
  }
  return stripped;
}

function shrinkTexture(
  texture: THREE.Texture,
  maxSize: number,
  sourceMap: Map<THREE.Texture["source"], THREE.Texture["source"]>,
  preserveOriginalSource = false,
): void {
  const { source } = texture;
  const cachedSource = sourceMap.get(source);
  if (cachedSource) {
    texture.dispose();
    if (cachedSource !== source) {
      texture.source = cachedSource;
      rebindLoadPersonTextureSource(texture, cachedSource);
    }
    texture.needsUpdate = true;
    return;
  }
  const image = getCanvasDrawableImage(texture);
  if (!image) return;
  const { width, height } = image;
  if (Math.max(width, height) <= maxSize) {
    if (shrunkSources.has(source)) texture.needsUpdate = true;
    return;
  }
  const scale = maxSize / Math.max(width, height);
  const canvas = createResizeCanvas(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  if (!canvas) return;
  const ctx = canvas.getContext("2d") as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return;
  if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
  try {
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  } catch {
    return;
  }
  texture.dispose();
  const lpEntry = loadPersonTextureGroups.get(texture);
  const excludeOwner =
    lpEntry && !lpEntry.group.disposed && lpEntry.group.owners.size === 1
      ? lpEntry.group
      : undefined;
  if (
    preserveOriginalSource ||
    isTextureSourceRetained(source, excludeOwner) ||
    hasSharedPersonTextureSource(source)
  ) {
    const nextSource = new THREE.TextureSource(canvas as unknown as HTMLCanvasElement);
    shrunkSources.add(nextSource);
    sourceMap.set(source, nextSource);
    texture.source = nextSource;
    rebindLoadPersonTextureSource(texture, nextSource);
  } else {
    closeUnsharedBitmap(source, excludeOwner);
    source.data = canvas;
    shrunkSources.add(source);
    sourceMap.set(source, source);
  }
  texture.needsUpdate = true;
}

function materialReferencesTexture(mat: THREE.Material, tex: THREE.Texture): boolean {
  for (const val of Object.values(mat as unknown as Record<string, unknown>)) {
    if (val === tex) return true;
  }
  return false;
}

export function capPersonTextures<T extends THREE.Object3D>(
  root: T,
  maxSize: number,
  which: "all" | "data" = "all",
): T {
  if (!Number.isFinite(maxSize) || maxSize <= 0) return root;
  const hasCanvas =
    (typeof document !== "undefined" && typeof document.createElement === "function") ||
    typeof OffscreenCanvas !== "undefined";
  if (!hasCanvas) return root;

  const sourceMap = new Map<THREE.Texture["source"], THREE.Texture["source"]>();
  const clonedTexMap = new Map<THREE.Texture, THREE.Texture>();
  const seen = new Set<THREE.Texture>();
  const needsResize = (tex: THREE.Texture): boolean => {
    if (sourceMap.has(tex.source)) return true;
    const img = getCanvasDrawableImage(tex);
    if (!img) return false;
    return Math.max(img.width, img.height) > maxSize;
  };
  const matHasCandidate = (mat: THREE.Material): boolean => {
    for (const [slot, val] of Object.entries(mat as unknown as Record<string, unknown>)) {
      if (!(val instanceof THREE.Texture) || val.isRenderTargetTexture) continue;
      if (which === "data" && !TEXTURE_DATA_SLOTS.has(slot)) continue;
      if (needsResize(val) || (!isSharedMaterial(mat) && shrunkSources.has(val.source))) {
        return true;
      }
    }
    return false;
  };

  const { materials } = isolateSharedMaterials(
    root,
    (_mesh, mat): mat is THREE.Material => matHasCandidate(mat),
    { inPlace: true },
  );

  for (const material of materials) {
    const rec = material as unknown as Record<string, unknown>;
    const origMat = isolatedMaterials.get(material)?.orig;
    for (const [slot, value] of Object.entries(rec)) {
      if (!(value instanceof THREE.Texture) || value.isRenderTargetTexture) continue;
      if (which === "data" && !TEXTURE_DATA_SLOTS.has(slot)) continue;
      const isSharedTex =
        isSharedCacheTexture(value) ||
        isPersistentTexture(value) ||
        (origMat !== undefined &&
          isSharedMaterial(origMat) &&
          materialReferencesTexture(origMat, value));
      if (isSharedTex) {
        if (!needsResize(value)) continue;
        let owned = clonedTexMap.get(value);
        if (!owned) {
          owned = value.clone();
          stripSharedUserData(owned);
          markOwnedCanvasTexture(owned, root);
          clonedTexMap.set(value, owned);
        }
        rec[slot] = owned;
        material.needsUpdate = true;
        if (!seen.has(owned)) {
          seen.add(owned);
          shrinkTexture(owned, maxSize, sourceMap, true);
        }
      } else if (!seen.has(value)) {
        seen.add(value);
        shrinkTexture(value, maxSize, sourceMap, false);
      }
    }
  }
  return root;
}

export function dedupPersonTextures<T extends THREE.Object3D>(
  root: T,
  keyPrefix: string,
  cache: Map<string, THREE.Texture["source"]> = sharedTextureSources,
  opts?: {
    readOnly?: boolean;
    visibleOnly?: boolean;
    onAdded?: (key: string, source: THREE.Texture["source"]) => void;
  },
): T {
  const seenMats = new Map<THREE.Material, number>();
  const displacedSources = new Set<THREE.Texture["source"]>();
  const readOnly = opts?.readOnly === true;
  const visibleOnly = opts?.visibleOnly === true;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (visibleOnly && !obj.visible) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      let ordinal = seenMats.get(material);
      if (ordinal === undefined) {
        ordinal = seenMats.size;
        seenMats.set(material, ordinal);
      }
      for (const [slot, value] of Object.entries(material as unknown as Record<string, unknown>)) {
        if (
          !(value instanceof THREE.Texture) ||
          value instanceof THREE.DataTexture ||
          value.isRenderTargetTexture ||
          isPersistentTexture(value)
        ) {
          continue;
        }
        const id = `${keyPrefix}|${ordinal}|${material.name}|${slot}`;
        const existing = cache.get(id);
        if (existing) {
          if (value.source !== existing) {
            displacedSources.add(value.source);
            value.dispose();
            value.source = existing;
            rebindLoadPersonTextureSource(value, existing);
            value.needsUpdate = true;
          }
          markSharedTextureSource(existing, cache);
        } else if (!readOnly) {
          cache.set(id, value.source);
          markSharedTextureSource(value.source, cache);
          opts?.onAdded?.(id, value.source);
        }
      }
    }
  });
  if (displacedSources.size > 0) {
    const stillUsedSources = new Set<THREE.Texture["source"]>();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) {
        for (const val of Object.values(material as unknown as Record<string, unknown>)) {
          if (val instanceof THREE.Texture) stillUsedSources.add(val.source);
        }
      }
    });
    for (const oldSource of displacedSources) {
      if (!stillUsedSources.has(oldSource)) closeUnsharedBitmap(oldSource);
    }
  }
  return root;
}

export interface LazyMorphRecord {
  readonly geometry: THREE.BufferGeometry;
  readonly dictionary: Record<string, number>;
}

export interface LazyMorphData {
  readonly morphAttributes: Partial<
    Record<
      keyof THREE.BufferGeometry["morphAttributes"],
      (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[]
    >
  >;
  readonly morphTargetsRelative: boolean;
}

export type LazyMorphDataProvider = () => LazyMorphData | null;

interface LazyMorphEntry {
  geometry: THREE.BufferGeometry | null;
  factory?: () => THREE.BufferGeometry;
  provider?: LazyMorphDataProvider;
  overlaySource?: THREE.BufferGeometry;
  dictionary: Record<string, number>;
  shared?: boolean;
}

const lazyMorphSource = new WeakMap<THREE.BufferGeometry, LazyMorphEntry>();
const morphFreeFromFull = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

function materializeLazyMorph(
  morphFree: THREE.BufferGeometry,
  entry: LazyMorphEntry,
): THREE.BufferGeometry {
  if (!entry.geometry && entry.factory) {
    entry.geometry = entry.factory();
    entry.factory = undefined;
    if (entry.shared) markSharedGeometry(entry.geometry);
    morphFreeFromFull.set(entry.geometry, morphFree);
  }
  return entry.geometry!;
}

export function getLazyMorphRecord(
  geometry: THREE.BufferGeometry,
): LazyMorphRecord | undefined {
  const entry = lazyMorphSource.get(geometry);
  if (!entry) return undefined;
  return {
    dictionary: entry.dictionary,
    get geometry() {
      return materializeLazyMorph(geometry, entry);
    },
  };
}

export function peekLazyMorphGeometry(
  geometry: THREE.BufferGeometry,
): THREE.BufferGeometry | null {
  return lazyMorphSource.get(geometry)?.geometry ?? null;
}

export function resolveLazyMorphGeometry(
  geometry: THREE.BufferGeometry,
): THREE.BufferGeometry | null {
  const entry = lazyMorphSource.get(geometry);
  if (!entry) return null;
  return materializeLazyMorph(geometry, entry);
}

export function registerLazyMorphPair(
  morphFree: THREE.BufferGeometry,
  full: THREE.BufferGeometry,
  dictionary: Record<string, number>,
): void {
  lazyMorphSource.set(morphFree, { geometry: full, dictionary: { ...dictionary } });
  morphFreeFromFull.set(full, morphFree);
}

export function registerLazyMorphFactory(
  morphFree: THREE.BufferGeometry,
  dictionary: Record<string, number>,
  factory: () => THREE.BufferGeometry,
  opts?: { shared?: boolean },
): void {
  lazyMorphSource.set(morphFree, {
    geometry: null,
    factory,
    dictionary: { ...dictionary },
    shared: opts?.shared,
  });
}

function extractLazyMorphData(geo: THREE.BufferGeometry | null): LazyMorphData | null {
  if (!geo) return null;
  const morphAttributes: Partial<
    Record<
      keyof THREE.BufferGeometry["morphAttributes"],
      (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[]
    >
  > = {};
  for (const key of Object.keys(geo.morphAttributes) as (keyof typeof geo.morphAttributes)[]) {
    const list = geo.morphAttributes[key];
    if (list && list.length > 0) morphAttributes[key] = list.slice();
  }
  return {
    morphAttributes,
    morphTargetsRelative: geo.morphTargetsRelative,
  };
}

export function unwrapLazyMorphSource(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  let cur = geometry;
  const seen = new Set<THREE.BufferGeometry>();
  while (!seen.has(cur)) {
    seen.add(cur);
    const entry = lazyMorphSource.get(cur);
    if (!entry?.overlaySource) break;
    cur = entry.overlaySource;
  }
  return cur;
}

export function getLazyMorphProvider(
  geometry: THREE.BufferGeometry,
): LazyMorphDataProvider | null {
  const root = unwrapLazyMorphSource(geometry);
  const entry = lazyMorphSource.get(root);
  if (!entry) return null;
  if (entry.provider) return entry.provider;
  if (isSharedGeometry(root)) {
    return () => extractLazyMorphData(resolveLazyMorphGeometry(root));
  }
  if (entry.geometry) {
    const data = extractLazyMorphData(entry.geometry);
    return () => data;
  }
  if (entry.factory) {
    const factory = entry.factory;
    let cached: LazyMorphData | null | undefined;
    return () => {
      if (cached === undefined) cached = extractLazyMorphData(factory());
      return cached;
    };
  }
  return null;
}

export function registerLazyMorphProvider(
  morphFree: THREE.BufferGeometry,
  dictionary: Record<string, number>,
  provider: LazyMorphDataProvider,
  opts?: { shared?: boolean; overlaySource?: THREE.BufferGeometry },
): void {
  lazyMorphSource.set(morphFree, {
    geometry: null,
    provider,
    overlaySource: opts?.overlaySource,
    dictionary: { ...dictionary },
    shared: opts?.shared,
    factory: () => {
      const data = provider();
      const fullCopy = makeShallowGeometry(morphFree, false);
      if (data) {
        fullCopy.morphTargetsRelative = data.morphTargetsRelative;
        for (const key of Object.keys(
          data.morphAttributes,
        ) as (keyof typeof data.morphAttributes)[]) {
          const list = data.morphAttributes[key];
          if (list) fullCopy.morphAttributes[key] = list.slice();
        }
      }
      return fullCopy;
    },
  });
}

export function registerLazyMorphOverlay(
  nextMorphFree: THREE.BufferGeometry,
  prevMorphFree: THREE.BufferGeometry,
  dictionary: Record<string, number>,
  opts?: { shared?: boolean },
): void {
  const rootSource = unwrapLazyMorphSource(prevMorphFree);
  const provider = getLazyMorphProvider(rootSource);
  if (provider) {
    registerLazyMorphProvider(nextMorphFree, dictionary, provider, {
      shared: opts?.shared,
      overlaySource: isSharedGeometry(rootSource) ? rootSource : undefined,
    });
    return;
  }
  registerLazyMorphFactory(
    nextMorphFree,
    dictionary,
    () => makeShallowGeometry(nextMorphFree, false),
    opts,
  );
}

export function makeShallowGeometry(
  source: THREE.BufferGeometry,
  includeMorphs: boolean,
): THREE.BufferGeometry {
  if (hasExternalSharedFlag(source)) markSharedGeometryAttributes(source);
  const copy = new THREE.BufferGeometry().setIndex(source.index);
  copy.attributes = { ...source.attributes };
  copy.groups = source.groups.map((g) => ({ ...g }));
  copy.morphTargetsRelative = source.morphTargetsRelative;
  copy.drawRange = { ...source.drawRange };
  if (source.boundingBox) copy.boundingBox = source.boundingBox.clone();
  if (source.boundingSphere) copy.boundingSphere = source.boundingSphere.clone();
  if (includeMorphs) {
    for (const key of Object.keys(source.morphAttributes) as (keyof typeof source.morphAttributes)[]) {
      const list = source.morphAttributes[key];
      if (list) copy.morphAttributes[key] = list.slice();
    }
  }
  return copy;
}

function hasAnyMorphAttributes(geo: THREE.BufferGeometry): boolean {
  for (const list of Object.values(geo.morphAttributes)) {
    if (list && list.length > 0) return true;
  }
  return false;
}

export function parkLazyMorphs(target: THREE.Object3D): number {
  let parked = 0;
  const parkMesh = (mesh: THREE.Mesh) => {
    const full = mesh.geometry;
    const dict = mesh.morphTargetDictionary;
    if (!dict || !hasAnyMorphAttributes(full)) return;
    if (lazyMorphSource.has(full)) return;
    const shared = isSharedGeometry(full);
    let morphFree = morphFreeFromFull.get(full);
    if (!morphFree) {
      morphFree = makeShallowGeometry(full, false);
      registerLazyMorphPair(morphFree, full, dict);
      if (shared) {
        markSharedGeometry(morphFree);
        registerDerivedGeometry(full, morphFree);
        const rec = lazyMorphSource.get(morphFree);
        if (rec) rec.shared = true;
      }
    }
    mesh.geometry = morphFree;
    mesh.morphTargetDictionary = undefined;
    mesh.morphTargetInfluences = undefined;
    parked++;
  };
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    parkMesh(target);
    return parked;
  }
  target.traverse((obj) => {
    if (obj instanceof THREE.Mesh) parkMesh(obj);
  });
  return parked;
}

function syncExtraAttributesForMorph(
  morphFree: THREE.BufferGeometry,
  full: THREE.BufferGeometry,
): THREE.BufferGeometry {
  const morphFreePos = morphFree.getAttribute("position");
  const fullPos = full.getAttribute("position");
  if (!morphFreePos || !fullPos || morphFreePos.count !== fullPos.count) return full;

  let extras: [string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute][] | null = null;
  for (const [name, attr] of Object.entries(morphFree.attributes)) {
    if (!attr || attr.count !== fullPos.count) continue;
    const existing = full.getAttribute(name);
    if (!existing || existing !== attr) {
      if (!extras) extras = [];
      extras.push([name, attr]);
    }
  }
  if (!extras) return full;

  if (isSharedGeometry(full) && !isSharedGeometry(morphFree)) {
    const overlay = makeShallowGeometry(full, true);
    for (const [name, attr] of extras) {
      overlay.setAttribute(name, attr);
    }
    morphFreeFromFull.set(overlay, morphFree);
    return overlay;
  }
  for (const [name, attr] of extras) {
    full.setAttribute(name, attr);
  }
  return full;
}

export function ensureFaceMorphs(target: THREE.Object3D): number {
  let hydrated = 0;
  const hydrateMesh = (mesh: THREE.Mesh) => {
    const morphFree = mesh.geometry;
    const entry = lazyMorphSource.get(morphFree);
    if (!entry) return;
    const full = syncExtraAttributesForMorph(morphFree, materializeLazyMorph(morphFree, entry));
    mesh.geometry = full;
    mesh.morphTargetDictionary = { ...entry.dictionary };
    const count = Math.max(
      Object.keys(entry.dictionary).length,
      full.morphAttributes.position?.length ?? 0,
    );
    mesh.morphTargetInfluences = Array.from({ length: count }, () => 0);
    for (const child of mesh.children) {
      if (child instanceof THREE.Mesh && child.userData?.__outlineHighlightOverlay === true) {
        child.geometry = mesh.geometry;
        child.morphTargetDictionary = mesh.morphTargetDictionary;
        child.morphTargetInfluences = mesh.morphTargetInfluences;
      }
    }
    hydrated++;
  };
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    hydrateMesh(target);
    return hydrated;
  }
  target.traverse((obj) => {
    if (obj instanceof THREE.Mesh) hydrateMesh(obj);
  });
  return hydrated;
}

export function stripAllMorphs(target: THREE.Object3D): number {
  let stripped = 0;
  const superseded: THREE.BufferGeometry[] = [];
  const stripMesh = (mesh: THREE.Mesh) => {
    const prev = mesh.geometry;
    const record = lazyMorphSource.get(prev);
    if (record) {
      mesh.geometry = makeShallowGeometry(prev, false);
      mesh.morphTargetDictionary = undefined;
      mesh.morphTargetInfluences = undefined;
      superseded.push(prev);
      stripped++;
      return;
    }
    if (!hasAnyMorphAttributes(prev) && !mesh.morphTargetDictionary) return;
    mesh.geometry = makeShallowGeometry(prev, false);
    mesh.morphTargetDictionary = undefined;
    mesh.morphTargetInfluences = undefined;
    superseded.push(prev);
    stripped++;
  };
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    stripMesh(target);
  } else {
    target.traverse((obj) => {
      if (obj instanceof THREE.Mesh) stripMesh(obj);
    });
  }
  if (superseded.length > 0) disposeSupersededGeometries(target, superseded);
  return stripped;
}

export function isZeroMorphAttribute(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): boolean {
  const hasW = attr.itemSize >= 4;
  for (let i = 0; i < attr.count; i++) {
    const sum =
      Math.abs(attr.getX(i)) +
      Math.abs(attr.getY(i)) +
      Math.abs(attr.getZ(i)) +
      (hasW ? Math.abs(attr.getW(i)) : 0);
    if (sum > 1e-5) {
      return false;
    }
  }
  return true;
}

interface LeanMorphEntry {
  geometry: THREE.BufferGeometry;
  indexMap: Map<number, number>;
  dropped: number;
}

const leanMorphCache = new WeakMap<THREE.BufferGeometry, LeanMorphEntry>();

function stripMeshZeroMorphs(
  mesh: THREE.Mesh,
  superseded?: THREE.BufferGeometry[],
): number {
  const srcGeo = mesh.geometry;
  const shapes = srcGeo.morphAttributes;
  const shapeKeys = Object.keys(shapes) as (keyof typeof shapes)[];
  const morphCount = shapeKeys.reduce((max, k) => Math.max(max, shapes[k]?.length ?? 0), 0);
  const dict = mesh.morphTargetDictionary;
  if (morphCount === 0 || !dict) return 0;
  const names = Object.entries(dict).sort((a, b) => a[1] - b[1]);
  if (!names.length) return 0;

  const shared = isSharedGeometry(srcGeo);
  let cached = shared ? leanMorphCache.get(srcGeo) : undefined;
  if (!cached) {
    const keptIndices: number[] = [];
    for (let i = 0; i < morphCount; i++) {
      const hasNonZero = shapeKeys.some((k) => {
        const attr = shapes[k]?.[i];
        return attr !== undefined && !isZeroMorphAttribute(attr);
      });
      if (hasNonZero) {
        keptIndices.push(i);
      }
    }
    const dropped = morphCount - keptIndices.length;
    const indexMap = new Map<number, number>();
    keptIndices.forEach((oldIdx, newIdx) => indexMap.set(oldIdx, newIdx));
    let lean: THREE.BufferGeometry;
    if (dropped === 0) {
      lean = srcGeo;
    } else {
      lean = makeShallowGeometry(srcGeo, false);
      if (keptIndices.length > 0) {
        for (const key of shapeKeys) {
          const list = shapes[key];
          if (list) lean.morphAttributes[key] = keptIndices.map((i) => list[i]!);
        }
      }
      if (shared) {
        markSharedGeometry(lean);
        registerDerivedGeometry(srcGeo, lean);
      }
    }
    cached = { geometry: lean, indexMap, dropped };
    if (shared) {
      leanMorphCache.set(srcGeo, cached);
    }
  }

  const keptNames = names.filter(([, oldIdx]) => cached.indexMap.has(oldIdx));
  const droppedForMesh = names.length - keptNames.length;
  if (droppedForMesh === 0 && cached.dropped === 0) return 0;

  if (cached.geometry !== srcGeo) {
    mesh.geometry = cached.geometry;
    superseded?.push(srcGeo);
  }
  if (keptNames.length > 0) {
    mesh.morphTargetDictionary = Object.fromEntries(
      keptNames.map(([name, oldIdx]) => [name, cached.indexMap.get(oldIdx)!]),
    );
    const firstList = Object.values(cached.geometry.morphAttributes).find(
      (list) => list && list.length > 0,
    );
    const count = firstList?.length ?? keptNames.length;
    mesh.morphTargetInfluences = Array.from({ length: count }, () => 0);
  } else {
    mesh.morphTargetDictionary = undefined;
    mesh.morphTargetInfluences = undefined;
  }
  return droppedForMesh;
}

interface SplitMorphEntry {
  staticGeometry: THREE.BufferGeometry;
  morphGeometry: THREE.BufferGeometry;
  staticVertices: Uint32Array;
  morphVertices: Uint32Array;
}

const splitMorphCache = new WeakMap<THREE.BufferGeometry, SplitMorphEntry | null>();

function sliceAttribute(
  src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  vertList: Uint32Array,
): THREE.BufferAttribute {
  const itemSize = src.itemSize;
  const count = vertList.length;
  if (src instanceof THREE.InterleavedBufferAttribute) {
    const srcArr = src.data.array;
    const stride = src.data.stride;
    const offset = src.offset;
    const Ctor = srcArr.constructor as new (length: number) => THREE.TypedArray;
    const dstArr = new Ctor(count * itemSize);
    for (let i = 0; i < count; i++) {
      const sOff = vertList[i]! * stride + offset;
      const dOff = i * itemSize;
      for (let k = 0; k < itemSize; k++) {
        dstArr[dOff + k] = srcArr[sOff + k]!;
      }
    }
    return new THREE.BufferAttribute(dstArr, itemSize, src.normalized);
  }
  const srcArr = src.array;
  const Ctor = srcArr.constructor as new (length: number) => THREE.TypedArray;
  const dstArr = new Ctor(count * itemSize);
  for (let i = 0; i < count; i++) {
    const sOff = vertList[i]! * itemSize;
    const dOff = i * itemSize;
    for (let k = 0; k < itemSize; k++) {
      dstArr[dOff + k] = srcArr[sOff + k]!;
    }
  }
  return new THREE.BufferAttribute(dstArr, itemSize, src.normalized);
}

function buildIndexAttribute(indices: number[], vertCount: number): THREE.BufferAttribute {
  const arr = vertCount <= 65535 ? new Uint16Array(indices) : new Uint32Array(indices);
  return new THREE.BufferAttribute(arr, 1);
}

function computeSplitMorphEntry(srcGeo: THREE.BufferGeometry): SplitMorphEntry | null {
  const pos = srcGeo.getAttribute("position");
  if (!pos || pos.count === 0) return null;
  const shapes = srcGeo.morphAttributes;
  const posTargets = shapes.position;
  if (!posTargets || posTargets.length === 0) return null;
  if (!srcGeo.morphTargetsRelative) return null;

  const verts = pos.count;
  const index = srcGeo.index;
  const rawIndexCount = index ? index.count : verts;
  if (rawIndexCount < 3) return null;
  if (
    srcGeo.drawRange.start > 0 ||
    (Number.isFinite(srcGeo.drawRange.count) && srcGeo.drawRange.count < rawIndexCount)
  ) {
    return null;
  }

  const attrLists: (readonly (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[])[] = [];
  let vdc = 0;
  for (const [key, list] of Object.entries(shapes)) {
    if (!list || list.length === 0) continue;
    attrLists.push(list);
    if (key === "position" || key === "normal" || key === "color") vdc++;
  }
  if (vdc === 0) vdc = 1;

  const moved = new Uint8Array(verts);
  for (const list of attrLists) {
    for (const attr of list) {
      const itemSize = attr.itemSize;
      const n = Math.min(verts, attr.count);
      if (
        !(attr instanceof THREE.InterleavedBufferAttribute) &&
        !attr.normalized &&
        itemSize === 3
      ) {
        const arr = attr.array;
        for (let v = 0; v < n; v++) {
          if (moved[v]) continue;
          const o = v * 3;
          const dx = arr[o]!;
          const dy = arr[o + 1]!;
          const dz = arr[o + 2]!;
          if (dx * dx + dy * dy + dz * dz > 1e-10) moved[v] = 1;
        }
      } else {
        for (let v = 0; v < n; v++) {
          if (moved[v]) continue;
          let sq = 0;
          for (let c = 0; c < itemSize; c++) {
            const d = attr.getComponent(v, c);
            sq += d * d;
          }
          if (sq > 1e-10) moved[v] = 1;
        }
      }
    }
  }

  const groups = srcGeo.groups.length
    ? srcGeo.groups
    : [{ start: 0, count: rawIndexCount, materialIndex: undefined as number | undefined }];
  const staticRemap = new Int32Array(verts).fill(-1);
  const morphRemap = new Int32Array(verts).fill(-1);
  const staticVertsArr: number[] = [];
  const morphVertsArr: number[] = [];
  const staticIndices: number[] = [];
  const morphIndices: number[] = [];
  const staticGroups: { start: number; count: number; materialIndex?: number }[] = [];
  const morphGroups: { start: number; count: number; materialIndex?: number }[] = [];
  let staticTris = 0;
  let morphTris = 0;

  const mapStatic = (v: number): number => {
    let id = staticRemap[v]!;
    if (id === -1) {
      id = staticVertsArr.length;
      staticRemap[v] = id;
      staticVertsArr.push(v);
    }
    return id;
  };
  const mapMorph = (v: number): number => {
    let id = morphRemap[v]!;
    if (id === -1) {
      id = morphVertsArr.length;
      morphRemap[v] = id;
      morphVertsArr.push(v);
    }
    return id;
  };

  for (const g of groups) {
    const sStart = staticIndices.length;
    const mStart = morphIndices.length;
    const end = Math.min(rawIndexCount, g.start + g.count);
    for (let i = g.start; i + 2 < end; i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      if (moved[a] || moved[b] || moved[c]) {
        morphIndices.push(mapMorph(a), mapMorph(b), mapMorph(c));
        morphTris++;
      } else {
        staticIndices.push(mapStatic(a), mapStatic(b), mapStatic(c));
        staticTris++;
      }
    }
    if (srcGeo.groups.length) {
      if (staticIndices.length > sStart) {
        staticGroups.push({
          start: sStart,
          count: staticIndices.length - sStart,
          materialIndex: g.materialIndex,
        });
      }
      if (morphIndices.length > mStart) {
        morphGroups.push({
          start: mStart,
          count: morphIndices.length - mStart,
          materialIndex: g.materialIndex,
        });
      }
    }
  }

  const morphVerts = morphVertsArr.length;
  if (
    staticTris === 0 ||
    morphTris === 0 ||
    !(verts * vdc > 16384 || morphVerts < verts * 0.75)
  ) {
    return null;
  }

  const staticVertices = Uint32Array.from(staticVertsArr);
  const morphVertices = Uint32Array.from(morphVertsArr);

  const staticGeometry = new THREE.BufferGeometry();
  const morphGeometry = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(srcGeo.attributes)) {
    const sAttr = sliceAttribute(attr, staticVertices);
    const mAttr = sliceAttribute(attr, morphVertices);
    if (name === "aSkinCurvature") {
      copySkinCurvatureMeta(attr, sAttr);
      copySkinCurvatureMeta(attr, mAttr);
    }
    staticGeometry.setAttribute(name, sAttr);
    morphGeometry.setAttribute(name, mAttr);
  }
  staticGeometry.setIndex(buildIndexAttribute(staticIndices, staticVertices.length));
  morphGeometry.setIndex(buildIndexAttribute(morphIndices, morphVertices.length));
  for (const g of staticGroups) staticGeometry.addGroup(g.start, g.count, g.materialIndex);
  for (const g of morphGroups) morphGeometry.addGroup(g.start, g.count, g.materialIndex);

  morphGeometry.morphTargetsRelative = srcGeo.morphTargetsRelative;
  for (const [key, list] of Object.entries(shapes)) {
    if (!list || list.length === 0) continue;
    morphGeometry.morphAttributes[key as keyof typeof shapes] = list.map((attr) =>
      sliceAttribute(attr, morphVertices),
    );
  }

  staticGeometry.computeBoundingBox();
  staticGeometry.computeBoundingSphere();
  morphGeometry.computeBoundingBox();
  morphGeometry.computeBoundingSphere();

  return { staticGeometry, morphGeometry, staticVertices, morphVertices };
}

function syncSplitExtraAttributes(
  srcGeo: THREE.BufferGeometry,
  entry: SplitMorphEntry,
  shared: boolean,
): void {
  for (const [name, attr] of Object.entries(srcGeo.attributes)) {
    if (!entry.staticGeometry.getAttribute(name)) {
      const sliced = sliceAttribute(attr, entry.staticVertices);
      if (name === "aSkinCurvature") copySkinCurvatureMeta(attr, sliced);
      entry.staticGeometry.setAttribute(name, sliced);
      if (shared) sharedCacheAttributes.add(sliced);
    }
    if (!entry.morphGeometry.getAttribute(name)) {
      const sliced = sliceAttribute(attr, entry.morphVertices);
      if (name === "aSkinCurvature") copySkinCurvatureMeta(attr, sliced);
      entry.morphGeometry.setAttribute(name, sliced);
      if (shared) sharedCacheAttributes.add(sliced);
    }
  }
}

export function splitStaticMorphMesh(target: THREE.Object3D): number {
  const candidates: THREE.Mesh[] = [];
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    candidates.push(target);
  } else {
    target.traverse((obj) => {
      if (obj instanceof THREE.Mesh) candidates.push(obj);
    });
  }

  let splitCount = 0;
  const superseded: THREE.BufferGeometry[] = [];
  for (const mesh of candidates) {
    const parent = mesh.parent;
    if (!parent) continue;
    const dict = mesh.morphTargetDictionary;
    const srcGeo = mesh.geometry;
    if (!dict || !srcGeo.morphAttributes.position?.length) continue;

    const shared = isSharedGeometry(srcGeo);
    let entry = shared ? splitMorphCache.get(srcGeo) : undefined;
    if (entry === undefined) {
      entry = computeSplitMorphEntry(srcGeo);
      if (entry && shared) {
        markSharedGeometry(entry.staticGeometry);
        markSharedGeometry(entry.morphGeometry);
        registerDerivedGeometry(srcGeo, entry.staticGeometry);
        registerDerivedGeometry(srcGeo, entry.morphGeometry);
      }
      if (shared) {
        splitMorphCache.set(srcGeo, entry);
      }
    }
    if (!entry) continue;
    syncSplitExtraAttributes(srcGeo, entry, shared);

    const sibling =
      mesh instanceof THREE.SkinnedMesh
        ? new THREE.SkinnedMesh(entry.morphGeometry, mesh.material)
        : new THREE.Mesh(entry.morphGeometry, mesh.material);
    sibling.name = `${mesh.name}__morph`;
    const siblingMats = Array.isArray(sibling.material) ? sibling.material : [sibling.material];
    for (const mat of siblingMats) {
      const meta = mat ? isolatedMaterials.get(mat) : undefined;
      if (meta) meta.meshes.add(sibling);
    }
    sibling.position.copy(mesh.position);
    sibling.quaternion.copy(mesh.quaternion);
    sibling.scale.copy(mesh.scale);
    sibling.matrixAutoUpdate = mesh.matrixAutoUpdate;
    if (!mesh.matrixAutoUpdate) sibling.matrix.copy(mesh.matrix);
    sibling.visible = mesh.visible;
    sibling.castShadow = mesh.castShadow;
    sibling.receiveShadow = mesh.receiveShadow;
    sibling.frustumCulled = mesh.frustumCulled;
    sibling.renderOrder = mesh.renderOrder;
    sibling.layers.mask = mesh.layers.mask;
    sibling.userData = { ...mesh.userData };
    sibling.morphTargetDictionary = { ...dict };
    const targetCount =
      entry.morphGeometry.morphAttributes.position?.length ?? Object.keys(dict).length;
    sibling.morphTargetInfluences = mesh.morphTargetInfluences
      ? mesh.morphTargetInfluences.slice()
      : Array.from({ length: targetCount }, () => 0);

    if (mesh instanceof THREE.SkinnedMesh && sibling instanceof THREE.SkinnedMesh && mesh.skeleton) {
      sibling.bind(mesh.skeleton, mesh.bindMatrix);
    }

    mesh.geometry = entry.staticGeometry;
    mesh.morphTargetDictionary = undefined;
    mesh.morphTargetInfluences = undefined;
    superseded.push(srcGeo);

    parent.add(sibling);
    splitCount++;
  }
  if (superseded.length > 0) disposeSupersededGeometries(target, superseded);
  return splitCount;
}

export function leanFace(
  target: THREE.Object3D,
  supersededOut?: THREE.BufferGeometry[] | Set<THREE.BufferGeometry>,
): number {
  let dropped = 0;
  const superseded: THREE.BufferGeometry[] = [];
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    dropped = stripMeshZeroMorphs(target, superseded);
  } else {
    target.traverse((obj) => {
      if (obj instanceof THREE.Mesh) dropped += stripMeshZeroMorphs(obj, superseded);
    });
  }
  if (supersededOut) {
    for (const geo of superseded) {
      if (Array.isArray(supersededOut)) supersededOut.push(geo);
      else supersededOut.add(geo);
    }
  } else if (superseded.length > 0) {
    disposeSupersededGeometries(target, superseded);
  }
  return dropped;
}

export function skeletonsMatch(
  bonesA: readonly THREE.Bone[],
  inversesA: readonly THREE.Matrix4[],
  bonesB: readonly THREE.Bone[],
  inversesB: readonly THREE.Matrix4[],
): boolean {
  if (bonesA.length !== bonesB.length || inversesA.length !== inversesB.length) return false;
  for (let i = 0; i < bonesA.length; i++) {
    if (bonesA[i] !== bonesB[i]) return false;
  }
  for (let i = 0; i < inversesA.length; i++) {
    const ea = inversesA[i]!.elements;
    const eb = inversesB[i]!.elements;
    for (let k = 0; k < 16; k++) {
      if (Math.abs(ea[k]! - eb[k]!) > 1e-5) return false;
    }
  }
  return true;
}

export function dedupActorSkeletons(root: THREE.Object3D): number {
  const canonical: THREE.Skeleton[] = [];
  const replaced = new Set<THREE.Skeleton>();
  const kept = new Set<THREE.Skeleton>();
  let merged = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.SkinnedMesh) || !obj.skeleton) return;
    const skel = obj.skeleton;
    const match = canonical.find((c) =>
      c === skel || skeletonsMatch(c.bones, c.boneInverses, skel.bones, skel.boneInverses),
    );
    if (match) {
      if (match !== skel) {
        replaced.add(skel);
        obj.bind(match, obj.bindMatrix);
        merged++;
      }
      kept.add(match);
    } else {
      canonical.push(skel);
      kept.add(skel);
    }
  });

  for (const oldSkel of replaced) {
    if (!kept.has(oldSkel)) oldSkel.dispose();
  }
  return merged;
}

const sharedCacheGeometries = new WeakSet<THREE.BufferGeometry>();
const sharedCacheAttributes = new WeakSet<THREE.BufferAttribute | THREE.InterleavedBufferAttribute>();
const sharedCacheInterleavedBuffers = new WeakSet<THREE.InterleavedBuffer>();
const sharedCacheMaterials = new WeakSet<THREE.Material>();
const sharedCacheTextures = new WeakSet<THREE.Texture>();
const cloneOwnedGeometries = new WeakSet<THREE.BufferGeometry>();
const cloneOwnedMaterials = new WeakSet<THREE.Material>();
const cloneOwnedTextures = new WeakSet<THREE.Texture>();
interface LoadPersonTextureEntry {
  readonly group: SharedCloneOwnership;
  readonly set: Set<THREE.Texture>;
  readonly sourceRefCounts: Map<THREE.Texture["source"], number>;
  trackedSource: THREE.Texture["source"];
}

const loadPersonTextureGroups = new WeakMap<THREE.Texture, LoadPersonTextureEntry>();
const loadPersonOwnershipGroups = new WeakSet<SharedCloneOwnership>();
const cachedSceneSources = new WeakMap<THREE.Object3D, Set<THREE.Texture["source"]>>();
const disposedCachedScenes = new WeakSet<THREE.Object3D>();
const derivedGeometries = new WeakMap<THREE.BufferGeometry, Set<THREE.BufferGeometry>>();

function hasExternalSharedFlag(
  res: { userData?: Record<string, unknown> } | null | undefined,
): boolean {
  return Boolean(res?.userData?.shared || res?.userData?.cached);
}

export function stripSharedUserData(res: { userData?: Record<string, unknown> }): void {
  if (!res.userData) return;
  if ("shared" in res.userData || "cached" in res.userData) {
    const next = { ...res.userData };
    delete next.shared;
    delete next.cached;
    res.userData = next;
  }
}

interface IsolatedMaterialMeta {
  readonly orig: THREE.Material;
  readonly owners: Set<symbol>;
  readonly meshes: Set<THREE.Mesh>;
  inPlaceMutated: boolean;
  disposed?: boolean;
}

const isolatedMaterials = new WeakMap<THREE.Material, IsolatedMaterialMeta>();

export interface IsolateSharedOptions {
  owner?: symbol;
  inPlace?: boolean;
}

export function markIsolatedMaterialsInPlace(materials: Iterable<THREE.Material>): void {
  for (const mat of materials) {
    const meta = isolatedMaterials.get(mat);
    if (meta) meta.inPlaceMutated = true;
  }
}

export function isSharedGeometry(geo: THREE.BufferGeometry): boolean {
  return (
    sharedCacheGeometries.has(geo) ||
    cloneOwnedGeometries.has(geo) ||
    hasExternalSharedFlag(geo)
  );
}

export function isSharedMaterial(mat: THREE.Material): boolean {
  return (
    sharedCacheMaterials.has(mat) ||
    cloneOwnedMaterials.has(mat) ||
    hasExternalSharedFlag(mat)
  );
}

export function isSharedCacheTexture(tex: THREE.Texture): boolean {
  if (sharedCacheTextures.has(tex) || cloneOwnedTextures.has(tex) || hasExternalSharedFlag(tex)) {
    return true;
  }
  const entry = loadPersonTextureGroups.get(tex);
  return Boolean(entry && !entry.group.disposed && entry.group.owners.size > 1);
}

function retainLoadPersonSource(
  group: SharedCloneOwnership,
  sourceRefCounts: Map<THREE.Texture["source"], number>,
  source: THREE.Texture["source"],
): void {
  const prev = sourceRefCounts.get(source) ?? 0;
  sourceRefCounts.set(source, prev + 1);
  if (prev === 0) retainTextureSourceConsumer(source, group);
}

function releaseLoadPersonSource(
  group: SharedCloneOwnership,
  sourceRefCounts: Map<THREE.Texture["source"], number>,
  source: THREE.Texture["source"],
): void {
  const prev = sourceRefCounts.get(source);
  if (prev === undefined) return;
  if (prev <= 1) {
    sourceRefCounts.delete(source);
    releaseTextureSourceConsumer(source, group);
  } else {
    sourceRefCounts.set(source, prev - 1);
  }
}

function rebindLoadPersonTextureSource(
  tex: THREE.Texture,
  nextSource: THREE.Texture["source"],
): void {
  const entry = loadPersonTextureGroups.get(tex);
  if (!entry || entry.group.disposed || entry.trackedSource === nextSource) return;
  releaseLoadPersonSource(entry.group, entry.sourceRefCounts, entry.trackedSource);
  entry.trackedSource = nextSource;
  retainLoadPersonSource(entry.group, entry.sourceRefCounts, nextSource);
}

function createOwnedTexturesGroupShell(
  owners: Iterable<THREE.Object3D>,
  ownedTextures: Set<THREE.Texture>,
  sourceRefCounts: Map<THREE.Texture["source"], number>,
): SharedCloneOwnership | null {
  const ownerList = [...new Set(owners)];
  if (ownerList.length === 0) return null;
  const group = attachCloneOwnership(ownerList[0]!, () => {
    for (const src of sourceRefCounts.keys()) {
      releaseTextureSourceConsumer(src, group);
    }
    sourceRefCounts.clear();
    const closedSources = new Set<THREE.Texture["source"]>();
    for (const tex of ownedTextures) {
      loadPersonTextureGroups.delete(tex);
      if (isPersistentTexture(tex) || sharedCacheTextures.has(tex)) continue;
      const src = tex.source;
      if (hasSharedPersonTextureSource(src)) {
        deferredSharedBitmapCloses.add(src);
      } else if (!isTextureSourceRetained(src) && !closedSources.has(src)) {
        closeUnsharedBitmap(src);
        closedSources.add(src);
      }
      tex.dispose();
    }
    ownedTextures.clear();
  });
  loadPersonOwnershipGroups.add(group);
  for (let i = 1; i < ownerList.length; i++) {
    joinCloneOwnership(group, ownerList[i]!);
  }
  return group;
}

export function attachOwnedTexturesOwnership(
  owner: THREE.Object3D,
  textures: Iterable<THREE.Texture>,
): SharedCloneOwnership | null {
  const ownedTextures = new Set<THREE.Texture>();
  for (const tex of textures) {
    if (
      !isOwnedCanvasTexture(tex) &&
      !isPersistentTexture(tex) &&
      !sharedCacheTextures.has(tex) &&
      !cloneOwnedTextures.has(tex) &&
      !hasExternalSharedFlag(tex) &&
      !loadPersonTextureGroups.has(tex)
    ) {
      ownedTextures.add(tex);
    }
  }
  if (ownedTextures.size === 0) return null;
  const sourceRefCounts = new Map<THREE.Texture["source"], number>();
  const group = createOwnedTexturesGroupShell([owner], ownedTextures, sourceRefCounts);
  if (!group) return null;
  for (const tex of ownedTextures) {
    const src = tex.source;
    retainLoadPersonSource(group, sourceRefCounts, src);
    loadPersonTextureGroups.set(tex, {
      group,
      set: ownedTextures,
      sourceRefCounts,
      trackedSource: src,
    });
  }
  return group;
}

export function shareOwnedTextures(
  from: THREE.Object3D,
  to: THREE.Object3D,
  textures: Iterable<THREE.Texture>,
): void {
  const unique = textures instanceof Set ? textures : new Set(textures);
  if (unique.size === 0) return;

  const byExistingGroup = new Map<
    SharedCloneOwnership,
    { groupSet: Set<THREE.Texture>; texList: THREE.Texture[] }
  >();
  const untracked = new Set<THREE.Texture>();

  for (const tex of unique) {
    if (
      isOwnedCanvasTexture(tex) ||
      isPersistentTexture(tex) ||
      sharedCacheTextures.has(tex) ||
      cloneOwnedTextures.has(tex) ||
      hasExternalSharedFlag(tex)
    ) {
      continue;
    }
    const entry = loadPersonTextureGroups.get(tex);
    if (!entry) {
      untracked.add(tex);
      continue;
    }
    if (entry.group.disposed) continue;
    let bucket = byExistingGroup.get(entry.group);
    if (!bucket) {
      bucket = { groupSet: entry.set, texList: [] };
      byExistingGroup.set(entry.group, bucket);
    }
    bucket.texList.push(tex);
  }

  for (const [existingGroup, { groupSet, texList }] of byExistingGroup) {
    if (texList.length >= groupSet.size) {
      joinCloneOwnership(existingGroup, from);
      joinCloneOwnership(existingGroup, to);
      continue;
    }
    const splitTextures = new Set(texList);
    const sourceRefCounts = new Map<THREE.Texture["source"], number>();
    const splitGroup = createOwnedTexturesGroupShell(
      [...existingGroup.owners, from, to],
      splitTextures,
      sourceRefCounts,
    );
    if (!splitGroup) continue;
    for (const tex of splitTextures) {
      retainLoadPersonSource(splitGroup, sourceRefCounts, tex.source);
    }
    for (const tex of splitTextures) {
      untrackLoadPersonTexture(tex);
    }
    for (const tex of splitTextures) {
      loadPersonTextureGroups.set(tex, {
        group: splitGroup,
        set: splitTextures,
        sourceRefCounts,
        trackedSource: tex.source,
      });
    }
  }

  if (untracked.size > 0) {
    const group = attachOwnedTexturesOwnership(from, untracked);
    if (group) joinCloneOwnership(group, to);
  }
}

export function untrackLoadPersonTexture(tex: THREE.Texture): void {
  const entry = loadPersonTextureGroups.get(tex);
  if (!entry) return;
  entry.set.delete(tex);
  loadPersonTextureGroups.delete(tex);
  releaseLoadPersonSource(entry.group, entry.sourceRefCounts, entry.trackedSource);
}

export interface ClonedMaterialBinding {
  mesh: THREE.Mesh;
  orig: THREE.Material;
  cloned: THREE.Material;
}

export function isolateMeshSharedMaterials<T extends THREE.Material>(
  obj: THREE.Mesh,
  matches: (mat: THREE.Material) => mat is T,
  materials: Set<T>,
  clonedMap: Map<THREE.Material, T>,
  bindings: ClonedMaterialBinding[],
  opts?: IsolateSharedOptions,
): boolean {
  const owner = opts?.owner;
  const inPlace = opts?.inPlace === true;
  let matchedAny = false;
  const mapMat = (m: THREE.Material): THREE.Material => {
    if (!matches(m)) return m;
    matchedAny = true;
    const existingMeta = isolatedMaterials.get(m);
    if (existingMeta) {
      if (inPlace) existingMeta.inPlaceMutated = true;
      else if (owner) existingMeta.owners.add(owner);
      existingMeta.meshes.add(obj);
      bindings.push({ mesh: obj, orig: existingMeta.orig, cloned: m });
      materials.add(m);
      return m;
    }
    if (!isSharedMaterial(m)) {
      materials.add(m);
      return m;
    }
    let next = clonedMap.get(m);
    if (!next) {
      next = m.clone() as T;
      stripSharedUserData(next);
      clonedMap.set(m, next);
      const owners = new Set<symbol>();
      if (!inPlace && owner) owners.add(owner);
      isolatedMaterials.set(next, {
        orig: m,
        owners,
        meshes: new Set([obj]),
        inPlaceMutated: inPlace,
      });
    } else {
      const meta = isolatedMaterials.get(next);
      if (meta) {
        if (inPlace) meta.inPlaceMutated = true;
        else if (owner) meta.owners.add(owner);
        meta.meshes.add(obj);
      }
    }
    materials.add(next);
    bindings.push({ mesh: obj, orig: m, cloned: next });
    return next;
  };
  if (Array.isArray(obj.material)) {
    let changed = false;
    const nextMats = obj.material.map((m) => {
      const mapped = mapMat(m);
      if (mapped !== m) changed = true;
      return mapped;
    });
    if (changed) obj.material = nextMats;
  } else {
    const mapped = mapMat(obj.material);
    if (mapped !== obj.material) obj.material = mapped;
  }
  return matchedAny;
}

export function isolateSharedMaterials<T extends THREE.Material>(
  target: THREE.Object3D | THREE.Material,
  matches: (mesh: THREE.Mesh | null, mat: THREE.Material) => mat is T,
  opts?: { inPlace?: boolean },
): {
  materials: T[];
  meshes: THREE.Mesh[];
  bindings: ClonedMaterialBinding[];
  clonedMap: Map<THREE.Material, T>;
  owner: symbol;
} {
  const owner = Symbol("isolated-material-owner");
  const inPlace = opts?.inPlace === true;
  const materials = new Set<T>();
  const meshes: THREE.Mesh[] = [];
  const clonedMap = new Map<THREE.Material, T>();
  const bindings: ClonedMaterialBinding[] = [];
  if (target instanceof THREE.Material) {
    if (matches(null, target)) {
      materials.add(target);
      const meta = isolatedMaterials.get(target);
      if (meta) {
        if (inPlace) meta.inPlaceMutated = true;
        else meta.owners.add(owner);
        clonedMap.set(meta.orig, target);
      }
    }
    return { materials: [...materials], meshes, bindings, clonedMap, owner };
  }
  const isoOpts: IsolateSharedOptions = { owner, inPlace };
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    if (
      isolateMeshSharedMaterials(
        target,
        (m): m is T => matches(target, m),
        materials,
        clonedMap,
        bindings,
        isoOpts,
      )
    ) {
      meshes.push(target);
    }
    return { materials: [...materials], meshes, bindings, clonedMap, owner };
  }
  target.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (
      isolateMeshSharedMaterials(
        obj,
        (m): m is T => matches(obj, m),
        materials,
        clonedMap,
        bindings,
        isoOpts,
      )
    ) {
      meshes.push(obj);
    }
  });
  return { materials: [...materials], meshes, bindings, clonedMap, owner };
}

export function releaseIsolatedMaterials(
  bindings: ClonedMaterialBinding[],
  clonedMap: Map<THREE.Material, THREE.Material>,
  detachHooks?: () => void,
  owner?: symbol,
): void {
  detachHooks?.();
  const targets = new Map<THREE.Material, THREE.Material>();
  for (const [orig, cloned] of clonedMap.entries()) targets.set(cloned, orig);
  for (const b of bindings) targets.set(b.cloned, b.orig);
  const toDispose: THREE.Material[] = [];
  for (const [cloned, orig] of targets.entries()) {
    const meta = isolatedMaterials.get(cloned);
    if (meta) {
      if (owner) meta.owners.delete(owner);
      if (meta.disposed) continue;
      if (meta.owners.size > 0 || meta.inPlaceMutated) continue;
      for (const mesh of meta.meshes) {
        if (Array.isArray(mesh.material)) {
          let changed = false;
          const next = mesh.material.map((m) => {
            if (m === cloned) {
              changed = true;
              return meta.orig;
            }
            return m;
          });
          if (changed) mesh.material = next;
        } else if (mesh.material === cloned) {
          mesh.material = meta.orig;
        }
      }
      meta.disposed = true;
      meta.meshes.clear();
      toDispose.push(cloned);
      continue;
    }
    for (const b of bindings) {
      if (b.cloned !== cloned) continue;
      if (Array.isArray(b.mesh.material)) {
        let changed = false;
        const next = b.mesh.material.map((m) => {
          if (m === cloned) {
            changed = true;
            return orig;
          }
          return m;
        });
        if (changed) b.mesh.material = next;
      } else if (b.mesh.material === cloned) {
        b.mesh.material = orig;
      }
    }
    toDispose.push(cloned);
  }
  for (const mat of toDispose) mat.dispose();
  bindings.length = 0;
  clonedMap.clear();
}

export function registerDerivedGeometry(
  sourceGeo: THREE.BufferGeometry,
  derivedGeo: THREE.BufferGeometry,
): void {
  if (sourceGeo === derivedGeo) return;
  let set = derivedGeometries.get(sourceGeo);
  if (!set) {
    set = new Set();
    derivedGeometries.set(sourceGeo, set);
  }
  set.add(derivedGeo);
}

function markSharedGeometryAttributes(geo: THREE.BufferGeometry): void {
  if (geo.index) sharedCacheAttributes.add(geo.index);
  for (const attr of Object.values(geo.attributes)) {
    if (!attr) continue;
    sharedCacheAttributes.add(attr);
    if (attr instanceof THREE.InterleavedBufferAttribute && attr.data) {
      sharedCacheInterleavedBuffers.add(attr.data);
    }
  }
  for (const list of Object.values(geo.morphAttributes)) {
    if (!list) continue;
    for (const attr of list) {
      if (!attr) continue;
      sharedCacheAttributes.add(attr);
      if (attr instanceof THREE.InterleavedBufferAttribute && attr.data) {
        sharedCacheInterleavedBuffers.add(attr.data);
      }
    }
  }
}

export function markSharedGeometry(geo: THREE.BufferGeometry): void {
  sharedCacheGeometries.add(geo);
  markSharedGeometryAttributes(geo);
}

function isSharedCacheAttr(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): boolean {
  if (sharedCacheAttributes.has(attr)) return true;
  if (attr instanceof THREE.InterleavedBufferAttribute && attr.data) {
    return sharedCacheInterleavedBuffers.has(attr.data);
  }
  return false;
}

export function disposeGeometryPreservingShared(geo: THREE.BufferGeometry): void {
  if (geo.index && isSharedCacheAttr(geo.index)) {
    geo.index = null;
  }
  const unshared: Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> = {};
  for (const [name, attr] of Object.entries(geo.attributes)) {
    if (attr && !isSharedCacheAttr(attr)) {
      unshared[name] = attr;
    }
  }
  geo.attributes = unshared;
  geo.dispose();
}

export function cloneGeometryIsolatingUnshared(
  srcGeo: THREE.BufferGeometry,
): THREE.BufferGeometry {
  const copy = new THREE.BufferGeometry();
  if (srcGeo.index) {
    copy.setIndex(isSharedCacheAttr(srcGeo.index) ? srcGeo.index : srcGeo.index.clone());
  }
  for (const [name, attr] of Object.entries(srcGeo.attributes)) {
    if (!attr) continue;
    const nextAttr = isSharedCacheAttr(attr) ? attr : attr.clone();
    if (name === "aSkinCurvature" && nextAttr !== attr) copySkinCurvatureMeta(attr, nextAttr);
    copy.setAttribute(name, nextAttr);
  }
  copy.groups = srcGeo.groups.map((g) => ({ ...g }));
  copy.morphTargetsRelative = srcGeo.morphTargetsRelative;
  copy.drawRange = { ...srcGeo.drawRange };
  if (srcGeo.boundingBox) copy.boundingBox = srcGeo.boundingBox.clone();
  if (srcGeo.boundingSphere) copy.boundingSphere = srcGeo.boundingSphere.clone();
  for (const key of Object.keys(srcGeo.morphAttributes) as (keyof typeof srcGeo.morphAttributes)[]) {
    const list = srcGeo.morphAttributes[key];
    if (list) {
      copy.morphAttributes[key] = list.map((attr) =>
        isSharedCacheAttr(attr) ? attr : attr.clone(),
      );
    }
  }
  const lazy = lazyMorphSource.get(srcGeo);
  if (lazy) {
    const rootSource = unwrapLazyMorphSource(srcGeo);
    const sourceProvider = getLazyMorphProvider(srcGeo);
    if (sourceProvider) {
      let cachedIsolated: LazyMorphData | null | undefined;
      const isolatedProvider: LazyMorphDataProvider = () => {
        if (cachedIsolated !== undefined) return cachedIsolated;
        const data = sourceProvider();
        if (!data) {
          cachedIsolated = null;
          return null;
        }
        const morphAttributes: Partial<
          Record<
            keyof THREE.BufferGeometry["morphAttributes"],
            (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[]
          >
        > = {};
        for (const key of Object.keys(
          data.morphAttributes,
        ) as (keyof typeof data.morphAttributes)[]) {
          const list = data.morphAttributes[key];
          if (list && list.length > 0) {
            morphAttributes[key] = list.map((attr) =>
              isSharedCacheAttr(attr) ? attr : attr.clone(),
            );
          }
        }
        cachedIsolated = {
          morphAttributes,
          morphTargetsRelative: data.morphTargetsRelative,
        };
        return cachedIsolated;
      };
      registerLazyMorphProvider(copy, lazy.dictionary, isolatedProvider, {
        overlaySource: isSharedGeometry(rootSource) ? rootSource : undefined,
      });
    }
  }
  return copy;
}

export function disposeSupersededGeometries(
  root: THREE.Object3D,
  superseded: Iterable<THREE.BufferGeometry>,
): number {
  const candidates = new Set<THREE.BufferGeometry>();
  for (const geo of superseded) {
    if (!isSharedGeometry(geo)) {
      candidates.add(geo);
      const lazyGeo = peekLazyMorphGeometry(geo);
      if (lazyGeo && !isSharedGeometry(lazyGeo)) candidates.add(lazyGeo);
      const parkedGeo = morphFreeFromFull.get(geo);
      if (parkedGeo && !isSharedGeometry(parkedGeo)) candidates.add(parkedGeo);
    }
  }
  if (candidates.size === 0) return 0;

  const activeGeos = new Set<THREE.BufferGeometry>();
  const activeAttrs = new Set<THREE.BufferAttribute | THREE.InterleavedBufferAttribute>();
  const activeInterleaved = new Set<THREE.InterleavedBuffer>();
  const recordActive = (geo: THREE.BufferGeometry) => {
    if (activeGeos.has(geo)) return;
    activeGeos.add(geo);
    if (geo.index) activeAttrs.add(geo.index);
    for (const attr of Object.values(geo.attributes)) {
      if (!attr) continue;
      activeAttrs.add(attr);
      if (attr instanceof THREE.InterleavedBufferAttribute && attr.data) {
        activeInterleaved.add(attr.data);
      }
    }
    const lazyGeo = peekLazyMorphGeometry(geo);
    if (lazyGeo) recordActive(lazyGeo);
    const parkedGeo = morphFreeFromFull.get(geo);
    if (parkedGeo) recordActive(parkedGeo);
  };
  const scan = (obj: THREE.Object3D) => {
    if (!(obj instanceof THREE.Mesh)) return;
    recordActive(obj.geometry);
  };
  if (root instanceof THREE.Mesh && root.children.length === 0) scan(root);
  else root.traverse(scan);

  const isKeptAttr = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean => {
    if (isSharedCacheAttr(attr) || activeAttrs.has(attr)) return true;
    if (attr instanceof THREE.InterleavedBufferAttribute && attr.data) {
      return activeInterleaved.has(attr.data);
    }
    return false;
  };

  let disposed = 0;
  for (const geo of candidates) {
    if (activeGeos.has(geo)) continue;
    if (geo.index && isKeptAttr(geo.index)) {
      geo.index = null;
    }
    const disposable: Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> = {};
    for (const [name, attr] of Object.entries(geo.attributes)) {
      if (attr && !isKeptAttr(attr)) {
        disposable[name] = attr;
      }
    }
    geo.attributes = disposable;
    geo.dispose();
    disposed++;
  }
  return disposed;
}

export function disposeTrackedMaterial(mat: THREE.Material): boolean {
  const meta = isolatedMaterials.get(mat);
  if (meta?.disposed) return false;
  if (meta) {
    meta.disposed = true;
    meta.meshes.clear();
  }
  mat.dispose();
  return true;
}

export function disposeSupersededMaterials(
  root: THREE.Object3D,
  superseded: Iterable<THREE.Material>,
): number {
  const candidates = new Set<THREE.Material>();
  for (const mat of superseded) {
    if (!isSharedMaterial(mat)) candidates.add(mat);
  }
  if (candidates.size === 0) return 0;

  const stillReferenced = new Set<THREE.Material>();
  const scan = (obj: THREE.Object3D) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) {
      if (candidates.has(m)) stillReferenced.add(m);
    }
    if (obj.customDepthMaterial && candidates.has(obj.customDepthMaterial)) {
      stillReferenced.add(obj.customDepthMaterial);
    }
    if (obj.customDistanceMaterial && candidates.has(obj.customDistanceMaterial)) {
      stillReferenced.add(obj.customDistanceMaterial);
    }
  };
  if (root instanceof THREE.Mesh && root.children.length === 0) scan(root);
  else root.traverse(scan);

  let disposed = 0;
  for (const mat of candidates) {
    if (!stillReferenced.has(mat) && disposeTrackedMaterial(mat)) {
      disposed++;
    }
  }
  return disposed;
}

export function markSharedCacheAssets(root: THREE.Object3D): void {
  let trackedSources = cachedSceneSources.get(root);
  if (!trackedSources) {
    trackedSources = new Set();
    cachedSceneSources.set(root, trackedSources);
  }
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    markSharedGeometry(obj.geometry);
    const lazy = lazyMorphSource.get(obj.geometry);
    if (lazy) {
      lazy.shared = true;
      if (lazy.geometry) markSharedGeometry(lazy.geometry);
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const allMats: THREE.Material[] = [...mats];
    if (obj.customDepthMaterial) allMats.push(obj.customDepthMaterial);
    if (obj.customDistanceMaterial) allMats.push(obj.customDistanceMaterial);
    for (const m of allMats) {
      if (!m) continue;
      sharedCacheMaterials.add(m);
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture) {
          sharedCacheTextures.add(val);
          trackedSources.add(val.source);
          retainTextureSourceConsumer(val.source, root);
          if (obj.visible) markSharedTextureSource(val.source, root);
        }
      }
    }
  });
}

export interface SharedCloneOwnership {
  readonly owners: Set<THREE.Object3D>;
  readonly onEmpty: () => void;
  disposed: boolean;
}

const cloneOwnershipGroups = new WeakMap<THREE.Object3D, Set<SharedCloneOwnership>>();

export function attachCloneOwnership(
  owner: THREE.Object3D,
  onEmpty: () => void,
): SharedCloneOwnership {
  const group: SharedCloneOwnership = { owners: new Set([owner]), onEmpty, disposed: false };
  let set = cloneOwnershipGroups.get(owner);
  if (!set) {
    set = new Set();
    cloneOwnershipGroups.set(owner, set);
  }
  set.add(group);
  return group;
}

export function joinCloneOwnership(group: SharedCloneOwnership, owner: THREE.Object3D): void {
  if (group.disposed) return;
  group.owners.add(owner);
  let set = cloneOwnershipGroups.get(owner);
  if (!set) {
    set = new Set();
    cloneOwnershipGroups.set(owner, set);
  }
  set.add(group);
}

export function shareCloneOwnership(from: THREE.Object3D, to: THREE.Object3D): void {
  const groups = cloneOwnershipGroups.get(from);
  if (!groups) return;
  for (const group of groups) joinCloneOwnership(group, to);
}

export function shareNonLoadPersonOwnership(from: THREE.Object3D, to: THREE.Object3D): void {
  const groups = cloneOwnershipGroups.get(from);
  if (!groups) return;
  for (const group of groups) {
    if (!loadPersonOwnershipGroups.has(group)) joinCloneOwnership(group, to);
  }
}

export function releaseCloneOwnership(root: THREE.Object3D): void {
  const toRelease: [THREE.Object3D, SharedCloneOwnership][] = [];
  root.traverse((obj) => {
    const groups = cloneOwnershipGroups.get(obj);
    if (!groups) return;
    for (const group of groups) toRelease.push([obj, group]);
    cloneOwnershipGroups.delete(obj);
  });
  for (const [obj, group] of toRelease) {
    group.owners.delete(obj);
    if (group.owners.size === 0 && !group.disposed) {
      group.disposed = true;
      group.onEmpty();
    }
  }
}

export function attachCloneAssetsOwnership(root: THREE.Object3D): SharedCloneOwnership | null {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  const collectMat = (m: THREE.Material | undefined) => {
    if (!m) return;
    for (const val of Object.values(m as unknown as Record<string, unknown>)) {
      if (
        val instanceof THREE.Texture &&
        isOwnedCanvasTexture(val) &&
        !isPersistentTexture(val) &&
        !cloneOwnedTextures.has(val)
      ) {
        texs.add(val);
      }
    }
    if (!isSharedMaterial(m)) mats.add(m);
  };
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.geometry && !isSharedGeometry(obj.geometry)) {
      geos.add(obj.geometry);
      const lazyGeo = peekLazyMorphGeometry(obj.geometry);
      if (lazyGeo && !isSharedGeometry(lazyGeo)) geos.add(lazyGeo);
      const parkedGeo = morphFreeFromFull.get(obj.geometry);
      if (parkedGeo && !isSharedGeometry(parkedGeo)) geos.add(parkedGeo);
    }
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) collectMat(m);
    collectMat(obj.customDepthMaterial);
    collectMat(obj.customDistanceMaterial);
  });
  if (geos.size === 0 && mats.size === 0 && texs.size === 0) return null;
  for (const g of geos) cloneOwnedGeometries.add(g);
  for (const m of mats) cloneOwnedMaterials.add(m);
  for (const t of texs) cloneOwnedTextures.add(t);
  return attachCloneOwnership(root, () => {
    for (const t of texs) {
      cloneOwnedTextures.delete(t);
      disposeSupersededOwnedTexture(t, root);
    }
    for (const g of geos) {
      cloneOwnedGeometries.delete(g);
      disposeGeometryPreservingShared(g);
    }
    for (const m of mats) {
      cloneOwnedMaterials.delete(m);
      disposeTrackedMaterial(m);
    }
  });
}

export function disposePersonClone(person: THREE.Object3D): void {
  const skeletons = new Set<THREE.Skeleton>();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  disposeRealisticEyesHandle(person);

  const collectMaterial = (m: THREE.Material | undefined) => {
    if (!m) return;
    for (const val of Object.values(m as unknown as Record<string, unknown>)) {
      if (
        val instanceof THREE.Texture &&
        isOwnedCanvasTexture(val) &&
        !isPersistentTexture(val) &&
        !cloneOwnedTextures.has(val)
      ) {
        textures.add(val);
      }
    }
    if (!isSharedMaterial(m)) materials.add(m);
  };

  person.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) {
      skeletons.add(obj.skeleton);
    }
    if (obj instanceof THREE.Mesh) {
      if (!isSharedGeometry(obj.geometry)) {
        geometries.add(obj.geometry);
        const lazyGeo = peekLazyMorphGeometry(obj.geometry);
        if (lazyGeo && !isSharedGeometry(lazyGeo)) geometries.add(lazyGeo);
        const parkedGeo = morphFreeFromFull.get(obj.geometry);
        if (parkedGeo && !isSharedGeometry(parkedGeo)) geometries.add(parkedGeo);
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) collectMaterial(m);
      if (obj.customDepthMaterial) {
        collectMaterial(obj.customDepthMaterial);
        obj.customDepthMaterial = undefined as unknown as THREE.Material;
      }
      if (obj.customDistanceMaterial) {
        collectMaterial(obj.customDistanceMaterial);
        obj.customDistanceMaterial = undefined as unknown as THREE.Material;
      }
    }
  });

  for (const skel of skeletons) skel.dispose();
  for (const tex of textures) disposeSupersededOwnedTexture(tex, person);
  for (const geo of geometries) disposeGeometryPreservingShared(geo);
  for (const mat of materials) disposeTrackedMaterial(mat);
  releaseCloneOwnership(person);
  person.removeFromParent();
}

export function disposeCachedPersonScenes(
  evicted: readonly THREE.Object3D[],
  keepScenes: readonly THREE.Object3D[],
): void {
  const targets = evicted.filter((root) => !disposedCachedScenes.has(root));
  if (targets.length === 0) return;
  for (const root of targets) disposedCachedScenes.add(root);

  const keepGeos = new Set<THREE.BufferGeometry>();
  const keepAttrs = new Set<THREE.BufferAttribute | THREE.InterleavedBufferAttribute>();
  const keepInterleaved = new Set<THREE.InterleavedBuffer>();
  const keepMats = new Set<THREE.Material>();
  const keepTexs = new Set<THREE.Texture>();
  const keepSources = new Set<THREE.Texture["source"]>();
  const keepSkels = new Set<THREE.Skeleton>();

  const recordKeepGeo = (geo: THREE.BufferGeometry) => {
    if (keepGeos.has(geo)) return;
    keepGeos.add(geo);
    if (geo.index) keepAttrs.add(geo.index);
    for (const attr of Object.values(geo.attributes)) {
      if (!attr) continue;
      keepAttrs.add(attr);
      if (attr instanceof THREE.InterleavedBufferAttribute && attr.data) {
        keepInterleaved.add(attr.data);
      }
    }
  };

  const collectGeoGraph = (
    rootGeo: THREE.BufferGeometry,
    visit: (g: THREE.BufferGeometry) => void,
    seen = new Set<THREE.BufferGeometry>(),
  ) => {
    if (seen.has(rootGeo)) return;
    seen.add(rootGeo);
    visit(rootGeo);
    const lazyGeo = peekLazyMorphGeometry(rootGeo);
    if (lazyGeo) collectGeoGraph(lazyGeo, visit, seen);
    const derived = derivedGeometries.get(rootGeo);
    if (derived) {
      for (const child of derived) {
        collectGeoGraph(child, visit, seen);
      }
    }
  };

  for (const root of keepScenes) {
    root.traverse((obj) => {
      if (obj instanceof THREE.SkinnedMesh && obj.skeleton) keepSkels.add(obj.skeleton);
      if (!(obj instanceof THREE.Mesh)) return;
      collectGeoGraph(obj.geometry, recordKeepGeo);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const allMats = [...mats, obj.customDepthMaterial, obj.customDistanceMaterial];
      for (const m of allMats) {
        if (!m) continue;
        keepMats.add(m);
        for (const val of Object.values(m as unknown as Record<string, unknown>)) {
          if (val instanceof THREE.Texture) {
            keepTexs.add(val);
            keepSources.add(val.source);
          }
        }
      }
    });
  }

  const evictedGeos = new Set<THREE.BufferGeometry>();
  const evictedMats = new Set<THREE.Material>();
  const evictedTexs = new Set<THREE.Texture>();
  const evictedSkels = new Set<THREE.Skeleton>();

  for (const root of targets) {
    const trackedSources = cachedSceneSources.get(root);
    if (trackedSources) {
      for (const src of trackedSources) {
        unmarkSharedTextureSource(src, root);
        releaseTextureSourceConsumer(src, root);
      }
      cachedSceneSources.delete(root);
    }
    disposeRealisticEyesHandle(root);
    root.traverse((obj) => {
      if (obj instanceof THREE.SkinnedMesh && obj.skeleton) evictedSkels.add(obj.skeleton);
      if (!(obj instanceof THREE.Mesh)) return;
      collectGeoGraph(obj.geometry, (g) => evictedGeos.add(g));
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const allMats = [...mats, obj.customDepthMaterial, obj.customDistanceMaterial];
      for (const m of allMats) {
        if (!m) continue;
        evictedMats.add(m);
        for (const val of Object.values(m as unknown as Record<string, unknown>)) {
          if (val instanceof THREE.Texture) {
            evictedTexs.add(val);
            unmarkSharedTextureSource(val.source, root);
            releaseTextureSourceConsumer(val.source, root);
          }
        }
      }
    });
  }

  for (const skel of evictedSkels) {
    if (!keepSkels.has(skel)) skel.dispose();
  }

  const closedSources = new Set<THREE.Texture["source"]>();
  for (const tex of evictedTexs) {
    if (keepTexs.has(tex) || isPersistentTexture(tex)) continue;
    const src = tex.source;
    if (!keepSources.has(src)) {
      if (hasSharedPersonTextureSource(src)) {
        deferredSharedBitmapCloses.add(src);
      } else if (!isTextureSourceRetained(src) && !closedSources.has(src)) {
        closeUnsharedBitmap(src);
        closedSources.add(src);
      }
    }
    tex.dispose();
  }

  const isKeptAttr = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean => {
    if (keepAttrs.has(attr)) return true;
    if (attr instanceof THREE.InterleavedBufferAttribute && attr.data) {
      return keepInterleaved.has(attr.data);
    }
    return false;
  };

  for (const geo of evictedGeos) {
    if (keepGeos.has(geo)) continue;
    derivedGeometries.delete(geo);
    if (geo.index && isKeptAttr(geo.index)) geo.index = null;
    if (keepAttrs.size > 0 || keepInterleaved.size > 0) {
      const disposableAttrs: Record<
        string,
        THREE.BufferAttribute | THREE.InterleavedBufferAttribute
      > = {};
      for (const [name, attr] of Object.entries(geo.attributes)) {
        if (attr && !isKeptAttr(attr)) disposableAttrs[name] = attr;
      }
      geo.attributes = disposableAttrs;
    }
    geo.dispose();
  }

  for (const mat of evictedMats) {
    if (!keepMats.has(mat)) mat.dispose();
  }
}

const HAIR_PARTS = new Set(["Hair", "Eyebrows"]);

function recolour(
  person: THREE.Object3D,
  look: PersonLook,
  droppedTextures?: Set<THREE.Texture>,
) {
  const dyes = Object.entries(look.dye ?? {});
  if (dyes.length > 0) {
    const matchedDyes = new Set<string>();
    const availableNames = new Set<string>();
    person.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const kind = o.userData.MhObjectType;
      if (look.mannequin && (FACE_PARTS.has(kind) || kind === "Basemesh")) return;
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (!m) continue;
        const matName = m.name ?? "";
        availableNames.add(matName);
        const dye = dyes.find(([word]) => matName.includes(word));
        if (dye) matchedDyes.add(dye[0]);
      }
    });
    const unused = dyes.map(([word]) => word).filter((word) => !matchedDyes.has(word));
    if (unused.length)
      throw new Error(
        `dye ${unused.join(", ")} matches no material of ${person.name || "this person"}; it has ${[...availableNames].join(", ")}`,
      );
  }
  const cloned = new Map<THREE.Material, Map<string, THREE.Material>>();
  const recolourOne = (raw: THREE.Material, kind: unknown): THREE.Material => {
    const material = raw as THREE.MeshStandardMaterial;
    const matName = material.name ?? "";
    const dye = dyes.find(([word]) => matName.includes(word));
    const isHair = !dye && !look.mannequin && look.hair !== undefined && HAIR_PARTS.has(kind as string);
    if (!dye && !isHair) return raw;
    const kindKey = dye ? `dye:${dye[0]}` : "hair";
    let byKind = cloned.get(raw);
    const existing = byKind?.get(kindKey);
    if (existing) return existing;
    let next: THREE.Material;
    if (dye) {
      if (droppedTextures && !isSharedMaterial(raw) && material.map instanceof THREE.Texture) {
        droppedTextures.add(material.map);
      }
      next = Object.assign(material.clone(), { map: null, color: new THREE.Color(dye[1]) });
    } else {
      next = Object.assign(material.clone(), { color: new THREE.Color(look.hair) });
    }
    stripSharedUserData(next);
    if (!byKind) {
      byKind = new Map();
      cloned.set(raw, byKind);
    }
    byKind.set(kindKey, next);
    return next;
  };
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const kind = o.userData.MhObjectType;
    if (look.mannequin && (FACE_PARTS.has(kind) || kind === "Basemesh")) return;
    if (Array.isArray(o.material)) {
      let changed = false;
      const next = o.material.map((m) => {
        if (!m) return m;
        const updated = recolourOne(m, kind);
        if (updated !== m) changed = true;
        return updated;
      });
      if (changed) o.material = next;
    } else if (o.material) {
      const updated = recolourOne(o.material, kind);
      if (updated !== o.material) o.material = updated;
    }
  });
  disposeSupersededMaterials(person, cloned.keys());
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
  const droppedTextures = new Set<THREE.Texture>();
  const supersededMaterials = new Set<THREE.Material>();
  if (!look.mannequin || hasDye) recolour(person, look, droppedTextures);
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
  let clayUsed = false;
  const collectMatTextures = (m: THREE.Material, into: Set<THREE.Texture>) => {
    for (const val of Object.values(m as unknown as Record<string, unknown>)) {
      if (val instanceof THREE.Texture) into.add(val);
    }
  };
  const clonedShared = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    const mats = Array.isArray(o.material)
      ? (o.material.filter(Boolean) as THREE.MeshStandardMaterial[])
      : o.material
        ? [o.material as THREE.MeshStandardMaterial]
        : [];
    const kind = o.userData.MhObjectType;
    const isMatCutout = (m: THREE.MeshStandardMaterial) =>
      m.transparent ||
      m.alphaHash ||
      m.alphaToCoverage ||
      m.alphaTest > 0 ||
      /opacity/i.test(m.name ?? "");
    if (
      clay &&
      (FACE_PARTS.has(kind) ||
        (!fromRecipe && mats.length > 0 && mats.every((m) => isMatCutout(m))))
    ) {
      for (const m of mats) {
        if (!isSharedMaterial(m)) collectMatTextures(m, droppedTextures);
        supersededMaterials.add(m);
      }
      o.material = clay;
      clayUsed = true;
      o.visible = false;
      return;
    }
    if (clay && (kind === "Basemesh" || !fromRecipe)) {
      for (const m of mats) {
        if (!isSharedMaterial(m)) collectMatTextures(m, droppedTextures);
        supersededMaterials.add(m);
      }
      o.material = clay;
      clayUsed = true;
      return;
    }
    const layer = o.userData.layer;
    const tuneMaterial = (orig: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
      const matName = orig.name ?? "";
      const isCutoutCard = !fromRecipe && isMatCutout(orig);
      const isHair =
        HAIR_PARTS.has(kind) ||
        kind === "Eyelashes" ||
        isCutoutCard ||
        /hair|brow|lash/i.test(matName);
      const isEye =
        !isHair &&
        (kind === "Eyes" ||
          /(?:^|[^a-z])eyes?(?:[^a-z]|$)|cornea|eyeball|iris/i.test(matName));
      const isTeeth = kind === "Teeth" || /teeth|tooth|tongue/i.test(matName);
      const isBodyAtlas =
        !isEye &&
        !isTeeth &&
        !fromRecipe &&
        /(?:^|[_-])body(?:$|[_-])/i.test(matName) &&
        !/skin|head|face/i.test(matName);
      const isSkin =
        !isEye &&
        !isTeeth &&
        (kind === "Basemesh" || (!isBodyAtlas && /skin|head|face/i.test(matName)));
      const cutoutCfg: { mode: HairTransparencyMode; alphaTest: number } | null =
        !isEye && (CUTOUT.has(kind) || orig.transparent || isCutoutCard)
          ? look.cutoutMode !== undefined
            ? {
                mode: look.cutoutMode,
                alphaTest: look.cutoutMode === "alphaTest" ? 0.55 : 0.35,
              }
            : fromRecipe
              ? { mode: "alphaToCoverage", alphaTest: 0.35 }
              : { mode: "alphaTest", alphaTest: 0.55 }
          : null;

      let material = orig;
      if (isSharedMaterial(orig)) {
        const cached = clonedShared.get(orig);
        if (cached) {
          material = cached;
          isolatedMaterials.get(cached)?.meshes.add(o);
        } else {
          const phys = orig as THREE.MeshPhysicalMaterial & { diffuseRoughness?: number };
          const needsCutoutChange =
            cutoutCfg !== null &&
            (orig.transparent !== false ||
              orig.depthWrite !== true ||
              (cutoutCfg.mode === "alphaHash"
                ? orig.alphaToCoverage !== false || orig.alphaTest !== 0 || orig.alphaHash !== true
                : cutoutCfg.mode === "alphaTest"
                  ? orig.alphaHash !== false ||
                    orig.alphaToCoverage !== false ||
                    orig.alphaTest !== cutoutCfg.alphaTest
                  : orig.alphaHash !== false ||
                    orig.alphaToCoverage !== true ||
                    orig.alphaTest !== cutoutCfg.alphaTest));
          const willChange =
            orig.metalness !== 0 ||
            (isEye
              ? orig.roughness > 0.08 ||
                (orig instanceof THREE.MeshPhysicalMaterial &&
                  (orig.clearcoat < 0.9 || orig.clearcoatRoughness > 0.05)) ||
                orig.alphaHash !== false ||
                orig.alphaToCoverage !== false ||
                orig.alphaTest !== 0
              : !isTeeth &&
                ((!orig.roughnessMap && orig.roughness < (isSkin ? 0.58 : isHair ? 0.62 : 0.82)) ||
                  (orig instanceof THREE.MeshPhysicalMaterial &&
                    (orig.specularIntensity > 0.35 ||
                      (fromRecipe && isSkin && (orig.sheen < 0.18 || (phys.diffuseRoughness ?? 0) < 0.35)) ||
                      (fromRecipe &&
                        !isSkin &&
                        !isHair &&
                        (orig.sheen < 0.25 || (phys.diffuseRoughness ?? 0) < 0.5)) ||
                      (!fromRecipe && !isHair && (phys.diffuseRoughness ?? 0) < 0.35))))) ||
            (typeof layer === "number" &&
              layer > 0 &&
              (!orig.polygonOffset ||
                orig.polygonOffsetFactor !== -layer ||
                orig.polygonOffsetUnits !== -layer * 4)) ||
            needsCutoutChange;
          if (!willChange) return orig;
          material = orig.clone();
          stripSharedUserData(material);
          clonedShared.set(orig, material);
          isolatedMaterials.set(material, {
            orig,
            owners: new Set(),
            meshes: new Set([o]),
            inPlaceMutated: true,
          });
        }
      }

      material.metalness = 0;
      if (isEye) {
        if (material.roughness > 0.08) material.roughness = 0.08;
        if (material instanceof THREE.MeshPhysicalMaterial) {
          if (material.clearcoat < 0.9) material.clearcoat = 0.9;
          if (material.clearcoatRoughness > 0.05) material.clearcoatRoughness = 0.05;
        }
      } else if (!isTeeth) {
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
      if (typeof layer === "number" && layer > 0) {
        material.polygonOffset = true;
        material.polygonOffsetFactor = -layer;
        material.polygonOffsetUnits = -layer * 4;
      }
      if (cutoutCfg) {
        configureHairTransparency(material, cutoutCfg);
      } else if (isEye) {
        material.alphaHash = false;
        material.alphaToCoverage = false;
        material.alphaTest = 0;
      }
      return material;
    };
    if (Array.isArray(o.material)) {
      let changed = false;
      const next = o.material.map((m) => {
        if (!m) return m;
        const tuned = tuneMaterial(m as THREE.MeshStandardMaterial);
        if (tuned !== m) changed = true;
        return tuned;
      });
      if (changed) o.material = next;
    } else if (o.material) {
      const tuned = tuneMaterial(o.material as THREE.MeshStandardMaterial);
      if (tuned !== o.material) o.material = tuned;
    }
  });
  if (clay && !clayUsed) {
    clay.dispose();
  }
  if (supersededMaterials.size > 0) {
    disposeSupersededMaterials(person, supersededMaterials);
  }
  if (look.mannequin) {
    stripAllMorphs(person);
  } else {
    stripOpaqueSpecularMap(person);
    if (look.leanFace !== false) {
      leanFace(person);
    }
  }
  if (droppedTextures.size > 0) {
    const stillUsed = new Set<THREE.Texture>();
    person.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || (look.mannequin && !o.visible)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) collectMatTextures(m, stillUsed);
      if (o.customDepthMaterial) collectMatTextures(o.customDepthMaterial, stillUsed);
      if (o.customDistanceMaterial) collectMatTextures(o.customDistanceMaterial, stillUsed);
    });
    for (const m of supersededMaterials) {
      if (isSharedMaterial(m)) collectMatTextures(m, stillUsed);
    }
    disposeDroppedPersonTextures(droppedTextures, stillUsed, person);
  }
  if (look.maxTextureSize !== undefined) {
    capPersonTextures(person, look.maxTextureSize);
  }
  if (!look.mannequin && look.faceGloss) {
    applyFaceGloss(person);
  }
  if (!look.mannequin && look.realism !== false) {
    const r = typeof look.realism === "object" ? look.realism : {};
    if (r.skin !== false) {
      applyRealisticSkin(
        person,
        fromRecipe
          ? {
              sssStrength: 0.72,
              poreStrength: 0.28,
              translucency: 0.3,
            }
          : {
              sssStrength: 0.22,
              poreStrength: 0,
              translucency: 0.12,
            },
      );
      if (!fromRecipe && r.paintedHair !== false) {
        mattePaintedHair(person);
      }
    }
    if (r.eyes !== false) {
      applyRealisticEyes(person);
    }
    const enableHair = fromRecipe ? r.hair !== false : r.hair === true;
    if (enableHair) {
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
  if (!look.mannequin && look.leanFace !== false) {
    splitStaticMorphMesh(person);
  }
  if (!look.mannequin && !look.eagerMorphs) {
    parkLazyMorphs(person);
  }
  if (!look.mannequin && !fromRecipe && typeof look.realism === "object" && look.realism.groomHair) {
    groomHair(person, ROCKETBOX_GROOM);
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
const TRANSIENT_LOADER_MSG = /\bfailed to load (?:buffer|image)\b/i;
const CLIENT_HTTP_STATUS_MSG = /\b4\d{2}\b/;

function httpStatusOf(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const rec = err as { status?: unknown; response?: { status?: unknown }; message?: unknown };
  if (typeof rec.response?.status === "number") return rec.response.status;
  if (typeof rec.status === "number") return rec.status;
  if (typeof rec.message === "string") {
    const m = /\b(?:responded with|HTTP)\s+(\d{3})\b/i.exec(rec.message);
    if (m) return Number(m[1]);
  }
  return null;
}

function isTransientLoadError(err: unknown, retryDomError = false): boolean {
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
  const rec = err as { code?: unknown; cause?: unknown; message?: unknown; name?: unknown; type?: unknown };
  if (retryDomError && rec.type === "error") return true;
  if (rec.name === "AbortError") return false;
  if (typeof rec.code === "string" && TRANSIENT_CODES.has(rec.code)) return true;
  if (typeof rec.message === "string") {
    if (TRANSIENT_MSG.test(rec.message)) return true;
    if (TRANSIENT_LOADER_MSG.test(rec.message) && !CLIENT_HTTP_STATUS_MSG.test(rec.message)) {
      return true;
    }
  }
  return rec.cause !== undefined && rec.cause !== err && isTransientLoadError(rec.cause, retryDomError);
}

async function retryLoad<T>(load: () => Promise<T>, retryDomError = false): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await load();
    } catch (err) {
      lastError = err;
      if (attempt === RETRY_DELAYS_MS.length || !isTransientLoadError(err, retryDomError)) throw err;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw lastError;
}

const people = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
let explicitTextureLoader = false;
let appliedGlobalTextureLoader: KTX2Loader | undefined;

export const setPersonTextureLoader = (loader: KTX2Loader | null) => {
  if (loader === null) {
    explicitTextureLoader = false;
    appliedGlobalTextureLoader = undefined;
    people.setKTX2Loader(null as unknown as KTX2Loader);
    return;
  }
  explicitTextureLoader = true;
  people.setKTX2Loader(loader);
};

function syncPersonTextureLoader(): void {
  if (explicitTextureLoader) return;
  const globalLoader = globalThis.__gohansKtx2Loader;
  if (globalLoader !== appliedGlobalTextureLoader) {
    people.setKTX2Loader((globalLoader ?? null) as unknown as KTX2Loader);
    appliedGlobalTextureLoader = globalLoader;
  }
}

export async function loadRawPersonScene(url: string): Promise<THREE.Object3D> {
  syncPersonTextureLoader();
  const { scene } = await retryLoad(() => people.loadAsync(url));
  scene.name = url
    .split("/")
    .pop()!
    .replace(/\.glb$/, "");
  stripOpaqueSpecularMap(scene);
  dedupActorSkeletons(scene);
  return scene;
}

export async function loadRawPerson(url: string): Promise<THREE.Object3D> {
  const scene = await loadRawPersonScene(url);
  attachOwnedTexturesOwnership(scene, collectPersonTextures(scene));
  return scene;
}

export async function loadPerson(url: string, look: PersonLook = {}): Promise<THREE.Object3D> {
  const scene = await loadRawPersonScene(url);
  const dedup = look.dedupTextures !== false;
  const capped = look.maxTextureSize !== undefined;
  const mannequin = Boolean(look.mannequin);
  const bucketKey = mannequin
    ? `${url}|mannequin|${look.maxTextureSize ?? "full"}`
    : `${url}|${look.maxTextureSize ?? "full"}`;
  const collectSceneTextures = (
    root: THREE.Object3D,
    into: Set<THREE.Texture>,
    visibleOnly = false,
  ) => {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || (visibleOnly && !obj.visible)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of [...mats, obj.customDepthMaterial, obj.customDistanceMaterial]) {
        if (!m) continue;
        for (const val of Object.values(m as unknown as Record<string, unknown>)) {
          if (val instanceof THREE.Texture) into.add(val);
        }
      }
    });
  };
  const initialTextures = new Set<THREE.Texture>();
  collectSceneTextures(scene, initialTextures);
  const addedSharedKeys: [string, THREE.Texture["source"]][] = [];
  try {
    if (dedup && !mannequin) {
      dedupPersonTextures(scene, bucketKey, sharedTextureSources, {
        readOnly: capped,
        onAdded: (key, source) => addedSharedKeys.push([key, source]),
      });
    }
    dressPerson(scene, look);
    if (dedup && (capped || mannequin)) {
      dedupPersonTextures(scene, bucketKey, sharedTextureSources, {
        visibleOnly: mannequin,
        onAdded: (key, source) => addedSharedKeys.push([key, source]),
      });
    }
    const survivingTextures = new Set<THREE.Texture>();
    collectSceneTextures(scene, survivingTextures, mannequin);
    attachOwnedTexturesOwnership(scene, survivingTextures);
    return scene;
  } catch (err) {
    if (addedSharedKeys.length > 0) {
      const removedSources = new Set<THREE.Texture["source"]>();
      for (const [key, source] of addedSharedKeys) {
        if (sharedTextureSources.get(key) === source) {
          sharedTextureSources.delete(key);
          removedSources.add(source);
        }
      }
      if (removedSources.size > 0) {
        const remaining = new Set(sharedTextureSources.values());
        for (const source of removedSources) {
          if (!remaining.has(source)) unmarkSharedTextureSource(source, sharedTextureSources);
        }
      }
    }
    const allTextures = new Set<THREE.Texture>(initialTextures);
    collectSceneTextures(scene, allTextures);
    disposePersonClone(scene);
    const closedSources = new Set<THREE.Texture["source"]>();
    for (const tex of allTextures) {
      if (isOwnedCanvasTexture(tex) || isPersistentTexture(tex) || sharedCacheTextures.has(tex)) {
        continue;
      }
      const src = tex.source;
      if (hasSharedPersonTextureSource(src)) {
        deferredSharedBitmapCloses.add(src);
      } else if (!isTextureSourceRetained(src) && !closedSources.has(src)) {
        closeUnsharedBitmap(src);
        closedSources.add(src);
      }
      tex.dispose();
    }
    throw err;
  }
}

export interface MotionLibrary {
  source: THREE.Object3D;
  clips: THREE.AnimationClip[];
  rig: MotionRig;
  file?: string;
}

export function stripMotionLibraryMeshes(root: THREE.Object3D): void {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) meshes.push(obj);
  });
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();
  const disposedSkels = new Set<THREE.Skeleton>();
  const closedSources = new Set<THREE.Texture["source"]>();

  for (const mesh of meshes) {
    if (mesh.children.length > 0 && mesh.parent) {
      const placeholder = new THREE.Object3D();
      placeholder.name = mesh.name;
      placeholder.position.copy(mesh.position);
      placeholder.quaternion.copy(mesh.quaternion);
      placeholder.scale.copy(mesh.scale);
      for (const child of mesh.children.slice()) placeholder.add(child);
      mesh.parent.add(placeholder);
    }
    mesh.removeFromParent();
    if (mesh instanceof THREE.SkinnedMesh && mesh.skeleton && !disposedSkels.has(mesh.skeleton)) {
      disposedSkels.add(mesh.skeleton);
      mesh.skeleton.dispose();
    }
    if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
      disposedGeos.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat || disposedMats.has(mat)) continue;
      disposedMats.add(mat);
      for (const val of Object.values(mat as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture && !disposedTexs.has(val)) {
          disposedTexs.add(val);
          if (!closedSources.has(val.source)) {
            closeUnsharedBitmap(val.source);
            closedSources.add(val.source);
          }
          val.dispose();
        }
      }
      mat.dispose();
    }
  }
}

const DUMMY_MOTION_KTX2_LOADER = {
  isKTX2Loader: true,
  parse(_buffer: ArrayBuffer, onLoad: (tex: THREE.DataTexture) => void) {
    onLoad(new THREE.DataTexture(new Uint8Array(4), 1, 1));
  },
  load(_url: string, onLoad: (tex: THREE.DataTexture) => void) {
    onLoad(new THREE.DataTexture(new Uint8Array(4), 1, 1));
  },
} as unknown as KTX2Loader;

function basePathOf(url: string): string {
  const clean = url.split(/[?#]/)[0] ?? url;
  const slash = clean.lastIndexOf("/");
  return slash >= 0 ? clean.slice(0, slash + 1) : "";
}

const SKELETON_FBX_IMAGE_RE = /\.(?:png|jpe?g|webp|bmp|gif|tga|tif|tiff)$/i;

export function createSkeletonFbxLoader(): FBXLoader {
  const manager = new THREE.LoadingManager();
  const revoked = new Set<string>();
  const noopLoader = {
    path: "",
    setPath(path: string | undefined) {
      this.path = path ?? "";
      return this;
    },
    load(url: string) {
      if (url.startsWith("blob:") && !revoked.has(url)) {
        revoked.add(url);
        URL.revokeObjectURL(url);
      }
      return new THREE.Texture();
    },
  };
  manager.addHandler(SKELETON_FBX_IMAGE_RE, noopLoader as unknown as THREE.Loader);
  return new FBXLoader(manager);
}

async function loadFbxMotion(url: string): Promise<{ source: THREE.Object3D; clips: THREE.AnimationClip[] }> {
  const res = await fetch(url);
  if (!res.ok) {
    const err = new Error(`FBX fetch failed: HTTP ${res.status} for ${url}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const buf = await res.arrayBuffer();
  const fbx = createSkeletonFbxLoader().parse(buf, basePathOf(url));
  return { source: fbx, clips: fbx.animations };
}

export async function loadMotions(url: string): Promise<MotionLibrary> {
  const loaded = /\.fbx$/i.test(url)
    ? await retryLoad(() => loadFbxMotion(url))
    : await retryLoad(() =>
        new GLTFLoader()
          .setMeshoptDecoder(MeshoptDecoder)
          .setKTX2Loader(DUMMY_MOTION_KTX2_LOADER)
          .loadAsync(url)
          .then((gltf) => ({ source: gltf.scene, clips: gltf.animations })),
      );
  stripMotionLibraryMeshes(loaded.source);
  return { ...loaded, rig: motionRigOf(loaded.source), file: url };
}

export function actOut(person: THREE.Object3D, library: MotionLibrary, clipName: string) {
  const clip = library.clips.find((c) => c.name === clipName);
  if (!clip)
    throw new Error(
      `no clip ${clipName}; there are ${library.clips.map((c) => c.name).join(", ")}`,
    );
  if (clip.tracks.some((tr) => tr.name.includes(".morphTargetInfluences"))) {
    ensureFaceMorphs(person);
  }
  const mixer = new THREE.AnimationMixer(person);
  const action = mixer.clipAction(motionFor(person, clip, library.source, library.rig));
  action.play();
  return { mixer, action, at: (seconds: number) => mixer.setTime(seconds) };
}
