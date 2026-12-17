import { loadSurface, standModel } from "film-stage/assets";
import { shadowed } from "film-stage/set-kit";
import * as THREE from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";

import { registerFallbackTextureUser, releaseDisposedMaterial } from "./materials";

export { shadowed };

export interface SetProgressiveHooks {
  onStageReady?: (root: THREE.Group, stageLabel: string) => void;
  yieldFrame?: () => Promise<void>;
  signal?: AbortSignal;
}

function createAbortError(): Error {
  const err = new Error("Set build aborted");
  err.name = "AbortError";
  return err;
}

export async function yieldSetStage(
  progressive: SetProgressiveHooks | undefined,
  root: THREE.Group,
  stageLabel: string,
): Promise<void> {
  if (!progressive) return;
  if (progressive.signal?.aborted) throw createAbortError();
  progressive.onStageReady?.(root, stageLabel);
  if (progressive.signal?.aborted) throw createAbortError();
  if (progressive.yieldFrame) {
    await progressive.yieldFrame();
  }
  if (progressive.signal?.aborted) throw createAbortError();
}

export interface AssetRecommendation {
  slot: string;
  id: string;
  license: string;
  note?: string;
}

const plainMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
const canvasTextureCache = new Map<string, THREE.CanvasTexture>();
const boxGeometryCache = new Map<string, THREE.BoxGeometry>();
const extraCacheClearers = new Set<() => void>();

export function registerPropCacheClearer(fn: () => void): void {
  extraCacheClearers.add(fn);
}

const cachedMaterialTextures = new WeakSet<THREE.Texture>();

export function isMarkedShared(resource: { userData?: Record<string, unknown> } | null | undefined): boolean {
  const ud = resource?.userData;
  return Boolean(ud && (ud.shared === true || ud.cached === true || ud.isPersistent === true));
}

export function markCachedMaterialTexture(texture: THREE.Texture): void {
  cachedMaterialTextures.add(texture);
}

export function createRng(seed = 1): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function plainMaterial(
  color: THREE.ColorRepresentation,
  roughness = 0.65,
  metalness = 0,
  opts?: { shared?: boolean; unique?: boolean },
): THREE.MeshStandardMaterial {
  if (!opts?.shared || opts.unique) {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness });
  }
  const hex = new THREE.Color(color).getHexString();
  const key = `${hex}|r${Math.round(roughness * 1000)}|m${Math.round(metalness * 1000)}`;
  let cached = plainMaterialCache.get(key);
  if (!cached) {
    cached = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    cached.userData = { ...cached.userData, shared: true, cached: true };
    plainMaterialCache.set(key, cached);
  }
  return cached;
}

export function cachedCanvasTexture(
  key: string,
  factory: () => THREE.CanvasTexture,
): THREE.CanvasTexture {
  let cached = canvasTextureCache.get(key);
  if (!cached) {
    cached = factory();
    cached.userData = { ...cached.userData, shared: true, cached: true };
    canvasTextureCache.set(key, cached);
  }
  return cached;
}

export function sharedBoxGeometry(w = 1, h = 1, d = 1): THREE.BoxGeometry {
  const key = `${w}x${h}x${d}`;
  let cached = boxGeometryCache.get(key);
  if (!cached) {
    cached = new THREE.BoxGeometry(w, h, d);
    cached.userData = { ...cached.userData, shared: true, cached: true };
    boxGeometryCache.set(key, cached);
  }
  return cached;
}

export function clearSharedPropCache(): void {
  for (const mat of plainMaterialCache.values()) mat.dispose();
  for (const tex of canvasTextureCache.values()) tex.dispose();
  for (const geo of boxGeometryCache.values()) geo.dispose();
  plainMaterialCache.clear();
  canvasTextureCache.clear();
  boxGeometryCache.clear();
  for (const fn of extraCacheClearers) fn();
}

export function disposeLight(light: THREE.Light): void {
  const shadow = (light as THREE.Light & { shadow?: THREE.LightShadow | null }).shadow;
  shadow?.map?.depthTexture?.dispose();
  shadow?.map?.dispose();
  shadow?.mapPass?.depthTexture?.dispose();
  shadow?.mapPass?.dispose();
  light.dispose();
}

const TEXTURE_SLOTS = [
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "lightMap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "specularColorMap",
  "specularIntensityMap",
  "thicknessMap",
  "transmissionMap",
] as const;

export interface MountSlotSpec {
  height: number;
  position?: readonly [number, number, number] | THREE.Vector3;
  yaw?: number;
  scale?: number | readonly [number, number, number];
  name?: string;
  shadow?: boolean;
}

export type FallbackFactory = () => THREE.Object3D | { group: THREE.Object3D };

export function markBorrowedSubtree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    obj.userData = { ...obj.userData, borrowedResources: true };
  });
}

export function cloneBorrowedModel<T extends THREE.Object3D>(src: T): T {
  const cloned = cloneSkeleton(src) as T;
  if (src.animations.length && !cloned.animations.length) {
    cloned.animations = [...src.animations];
  }
  markBorrowedSubtree(cloned);
  cloned.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) {
      obj.userData.ownedSkeleton = true;
    }
  });
  return cloned;
}

export function markShared<T extends { userData: Record<string, unknown> }>(resource: T): T {
  resource.userData.shared = true;
  return resource;
}

export function markOwnedTexture<T extends THREE.Texture>(texture: T): T {
  texture.userData.owned = true;
  return texture;
}

export function collectOwnedMaterialTextures(
  mat: THREE.Material | null | undefined,
  owned: THREE.Texture[] | Set<THREE.Texture>,
): void {
  if (!mat || isMarkedShared(mat)) return;
  const rec = mat as unknown as Record<string, unknown>;
  const seen = owned instanceof Set ? owned : new Set(owned);
  for (const slot of TEXTURE_SLOTS) {
    const val = rec[slot];
    if (
      val instanceof THREE.Texture &&
      !val.isRenderTargetTexture &&
      !isMarkedShared(val) &&
      !cachedMaterialTextures.has(val) &&
      !seen.has(val)
    ) {
      seen.add(val);
      if (Array.isArray(owned)) owned.push(val);
    }
  }
}

export async function tryLoadOptionalSurface(
  base: string | undefined,
  rel: string,
  ownedTextures: THREE.Texture[] | Set<THREE.Texture>,
  opts?: Parameters<typeof loadSurface>[1],
): Promise<THREE.MeshStandardMaterial | null> {
  if (base === undefined) return null;
  try {
    const cleanBase = base.replace(/\/+$/, "");
    const cleanRel = rel.replace(/^\/+/, "");
    const url = cleanBase ? `${cleanBase}/${cleanRel}` : cleanRel;
    const mat = await loadSurface(url, opts);
    mat.metalness = 0;
    collectOwnedMaterialTextures(mat, ownedTextures);
    return mat;
  } catch {
    return null;
  }
}

export function mountOrFallback(
  slotModel: THREE.Object3D | null | undefined,
  spec: number | MountSlotSpec,
  fallbackFactory: FallbackFactory,
): THREE.Group {
  const opts: MountSlotSpec = typeof spec === "number" ? { height: spec } : spec;
  let mounted: THREE.Group;

  if (slotModel) {
    const cloned = cloneBorrowedModel(slotModel);
    mounted = standModel(cloned, opts.height);
  } else {
    const built = fallbackFactory();
    const raw = built instanceof THREE.Object3D ? built : built.group;
    const hasCleanTransform =
      raw instanceof THREE.Group &&
      raw.position.lengthSq() === 0 &&
      raw.rotation.x === 0 &&
      raw.rotation.y === 0 &&
      raw.rotation.z === 0 &&
      raw.scale.x === 1 &&
      raw.scale.y === 1 &&
      raw.scale.z === 1;
    if (hasCleanTransform) {
      mounted = raw;
    } else {
      mounted = new THREE.Group();
      mounted.add(raw);
    }
  }

  if (opts.name) mounted.name = opts.name;
  if (opts.scale !== undefined) {
    if (typeof opts.scale === "number") {
      mounted.scale.multiplyScalar(opts.scale);
    } else {
      mounted.scale.set(
        mounted.scale.x * opts.scale[0],
        mounted.scale.y * opts.scale[1],
        mounted.scale.z * opts.scale[2],
      );
    }
  }
  if (opts.yaw !== undefined) mounted.rotation.y = opts.yaw;
  if (opts.position !== undefined) {
    if (opts.position instanceof THREE.Vector3) {
      mounted.position.copy(opts.position);
    } else {
      mounted.position.set(opts.position[0], opts.position[1], opts.position[2]);
    }
  }
  if (opts.shadow !== false) shadowed(mounted);
  return mounted;
}

export interface DisposeOptions {
  skipMaterials?: Iterable<THREE.Material>;
  skipObjects?: Iterable<THREE.Object3D>;
  ownedTextures?: ReadonlySet<THREE.Texture>;
}

export function cloneBorrowedMaterial<T extends THREE.Material>(mat: T): T {
  const cloned = mat.clone() as T;
  const ud: Record<string, unknown> = {
    ...cloned.userData,
    clonedFromBorrowed: true,
  };
  delete ud.shared;
  delete ud.cached;
  delete ud.isPersistent;
  cloned.userData = ud;
  if (cloned instanceof THREE.MeshStandardMaterial) {
    registerFallbackTextureUser(cloned);
  }
  return cloned;
}

export function disposeObject3D(
  root: THREE.Object3D,
  optsOrOwned?: DisposeOptions | ReadonlySet<THREE.Texture>,
): void {
  const opts: DisposeOptions =
    optsOrOwned && "has" in optsOrOwned ? { ownedTextures: optsOrOwned } : (optsOrOwned ?? {});
  const skipMatSet = new Set<THREE.Material>(opts.skipMaterials);
  const skipObjSet = new Set<THREE.Object3D>(opts.skipObjects);
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>(opts.ownedTextures);
  const lights = new Set<THREE.Light>();
  const instancedMeshes = new Set<THREE.InstancedMesh>();
  const skeletons = new Set<THREE.Skeleton>();

  const visit = (obj: THREE.Object3D, insideBorrowed: boolean): void => {
    if (skipObjSet.has(obj)) return;
    const isBorrowed = insideBorrowed || obj.userData?.borrowedResources === true;

    if (obj instanceof THREE.InstancedMesh && !isBorrowed && !isMarkedShared(obj)) {
      instancedMeshes.add(obj);
    }

    if (
      obj instanceof THREE.SkinnedMesh &&
      obj.skeleton &&
      (!isBorrowed || obj.userData?.ownedSkeleton === true) &&
      !isMarkedShared(obj)
    ) {
      skeletons.add(obj.skeleton);
    }

    if (obj instanceof THREE.Light && !isBorrowed && !isMarkedShared(obj)) {
      lights.add(obj);
    }

    if (!isBorrowed) {
      const attachedOwned = obj.userData?.ownedTextures;
      if (attachedOwned instanceof Set || Array.isArray(attachedOwned)) {
        for (const tex of attachedOwned) {
          if (tex instanceof THREE.Texture) textures.add(tex);
        }
      }
    }

    const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (
      withGeo.geometry &&
      !(obj instanceof THREE.Sprite && obj.userData?.ownedGeometry !== true) &&
      obj.userData?.borrowedGeometry !== true &&
      !isMarkedShared(withGeo.geometry) &&
      (!isBorrowed || obj.userData?.ownedGeometry === true)
    ) {
      geometries.add(withGeo.geometry);
    }

    const collectMaterial = (mat: THREE.Material | null | undefined): void => {
      if (!mat || isMarkedShared(mat) || skipMatSet.has(mat)) return;
      const isClonedBorrowed = mat.userData?.clonedFromBorrowed === true;
      if (isBorrowed && !isClonedBorrowed) return;
      materials.add(mat);
      if (isClonedBorrowed) return;
      const rec = mat as unknown as Record<string, unknown>;
      for (const slot of TEXTURE_SLOTS) {
        const val = rec[slot];
        if (val instanceof THREE.Texture && val.userData?.owned === true && !isMarkedShared(val)) {
          textures.add(val);
        }
      }
    };

    const withMat = obj as THREE.Object3D & {
      material?: THREE.Material | THREE.Material[];
      customDepthMaterial?: THREE.Material | null;
      customDistanceMaterial?: THREE.Material | null;
    };
    if (obj.userData?.borrowedMaterial !== true) {
      if (withMat.material) {
        const mats = Array.isArray(withMat.material) ? withMat.material : [withMat.material];
        for (const mat of mats) collectMaterial(mat);
      }
      collectMaterial(withMat.customDepthMaterial);
      collectMaterial(withMat.customDistanceMaterial);
    }

    for (const child of obj.children) {
      visit(child, isBorrowed);
    }
  };

  visit(root, false);

  for (const im of instancedMeshes) im.dispose();
  for (const skeleton of skeletons) skeleton.dispose();
  for (const geo of geometries) geo.dispose();
  for (const mat of materials) {
    mat.dispose();
    if (mat instanceof THREE.MeshStandardMaterial) {
      releaseDisposedMaterial(mat);
    }
  }
  for (const light of lights) disposeLight(light);
  for (const tex of textures) {
    if (!tex.isRenderTargetTexture && !isMarkedShared(tex)) tex.dispose();
  }
}
