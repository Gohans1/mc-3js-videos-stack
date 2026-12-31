import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { GroundedSkybox } from "three/addons/objects/GroundedSkybox.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { createCanvas } from "./canvas";
import {
  type Equirect,
  halfFloats,
  type HdriSun,
  keyEdit,
  splitSun,
  unclippedHdr,
} from "./hdri-sun";
import { addMaterialHook, hasMaterialHook } from "./material-hooks";
import { mulberry32 } from "./random";

export { type Equirect, type HdriSun, hdriSun, splitSun } from "./hdri-sun";

const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
let modelKtx2Loader: KTX2Loader | null = null;
let surfaceKtx2Loader: KTX2Loader | null = null;
export const getModelTextureLoader = (): KTX2Loader | null => modelKtx2Loader;
export const getSurfaceTextureLoader = (): KTX2Loader | null => surfaceKtx2Loader;
export const setModelTextureLoader = (loader: KTX2Loader | null) => {
  modelKtx2Loader = loader;
  gltf.setKTX2Loader(loader as KTX2Loader);
};
export const setSurfaceTextureLoader = (loader: KTX2Loader | null) => {
  surfaceKtx2Loader = loader;
};
export const clearModelTextureLoader = (
  expected: KTX2Loader,
  fallback: KTX2Loader | null = null,
) => {
  if (modelKtx2Loader === expected) setModelTextureLoader(fallback);
};
export const clearSurfaceTextureLoader = (
  expected: KTX2Loader,
  fallback: KTX2Loader | null = null,
) => {
  if (surfaceKtx2Loader === expected) setSurfaceTextureLoader(fallback);
};
const ANISOTROPY = 8;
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
  /\b(?:failed to fetch|fetch failed|network\s*error|load failed|unable to connect|connection reset|connection refused|socket hang up|socket closed|econnreset|econnrefused|etimedout|epipe|broken pipe|timed out|timeout|failed to load buffer|failed to load image)\b/i;

function httpStatusOf(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const rec = err as { status?: unknown; response?: { status?: unknown }; message?: unknown };
  if (typeof rec.response?.status === "number") return rec.response.status;
  if (typeof rec.status === "number") return rec.status;
  if (typeof rec.message === "string") {
    const m = /\b(?:responded with|status(?:\s+code)?|HTTP(?:\/\d(?:\.\d)?)?)\s+(\d{3})\b/i.exec(
      rec.message,
    );
    if (m) return Number(m[1]);
  }
  return null;
}

function isTransientLoadError(err: unknown, retryDomError = false): boolean {
  if (retryDomError && typeof Event !== "undefined" && err instanceof Event && err.type === "error")
    return true;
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
  return (
    rec.cause !== undefined && rec.cause !== err && isTransientLoadError(rec.cause, retryDomError)
  );
}

async function retryLoad<T>(
  load: () => Promise<T>,
  opts: { retryDomError?: boolean } = {},
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await load();
    } catch (err) {
      lastError = err;
      if (attempt === RETRY_DELAYS_MS.length || !isTransientLoadError(err, opts.retryDomError))
        throw err;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw lastError;
}

interface ModelCacheSlot {
  promise: Promise<THREE.Object3D>;
  template?: THREE.Object3D;
  cached: boolean;
  waiters: number;
  totalWaiters: number;
  claimed: boolean;
}

const models = new Map<string, ModelCacheSlot>();
const processedModels = new Map<string, ModelCacheSlot>();
const resolvedModelTemplates = new Set<THREE.Object3D>();
const deferredEvictedSlots = new Set<ModelCacheSlot>();
const evictedModelBitmaps = new WeakMap<object, { count: number; bitmap: { close: () => void } }>();
const activeEvictedModelBitmaps = new Set<object>();
const trackedEvictedTextures = new WeakSet<THREE.Texture>();
let modelCacheGen = 0;

function addTextureImages(tex: THREE.Texture, target: Set<unknown>): void {
  if (tex.source?.data) target.add(tex.source.data);
  if (tex.image) target.add(tex.image);
}

function isImageProtectedByModelCache(img: unknown): boolean {
  const hasImg = (root: THREE.Object3D): boolean => {
    let found = false;
    root.traverse((o) => {
      if (found) return;
      const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
      if (!withMat.material) return;
      for (const mat of [withMat.material].flat()) {
        if (!mat || found) continue;
        for (const val of Object.values(mat)) {
          if (val instanceof THREE.Texture && (val.source?.data === img || val.image === img)) {
            found = true;
            return;
          }
        }
        if (mat instanceof THREE.ShaderMaterial) {
          for (const uniform of Object.values(mat.uniforms)) {
            const v = uniform?.value;
            if (v instanceof THREE.Texture && (v.source?.data === img || v.image === img)) {
              found = true;
              return;
            }
          }
        }
      }
    });
    return found;
  };
  for (const tpl of resolvedModelTemplates) {
    if (hasImg(tpl)) return true;
  }
  for (const slot of deferredEvictedSlots) {
    if (slot.template && hasImg(slot.template)) return true;
  }
  return false;
}

function trackEvictedTextureBitmap(tex: THREE.Texture): void {
  if (trackedEvictedTextures.has(tex)) return;
  const img = (tex.source?.data ?? tex.image) as { close?: () => void } | null | undefined;
  if (!img || typeof img.close !== "function") return;
  trackedEvictedTextures.add(tex);
  let entry = evictedModelBitmaps.get(img);
  if (!entry) {
    entry = { count: 0, bitmap: img as { close: () => void } };
    evictedModelBitmaps.set(img, entry);
  }
  entry.count++;
  activeEvictedModelBitmaps.add(img);
  let released = false;
  const ownDispose = Object.prototype.hasOwnProperty.call(tex, "dispose") ? tex.dispose : null;
  tex.dispose = function (this: THREE.Texture) {
    if (ownDispose) ownDispose.call(this);
    else THREE.Texture.prototype.dispose.call(this);
    if (released) return;
    released = true;
    entry.count--;
    if (entry.count <= 0) {
      activeEvictedModelBitmaps.delete(img);
      if (!isImageProtectedByModelCache(img)) {
        evictedModelBitmaps.delete(img);
        entry.bitmap.close();
      }
    }
  };
}

function trackEvictedModelBitmaps(root: THREE.Object3D): void {
  for (const tex of collectModelTextures(root)) {
    trackEvictedTextureBitmap(tex);
  }
}

function collectModelTextures(root: THREE.Object3D): Set<THREE.Texture> {
  const textures = new Set<THREE.Texture>();
  root.traverse((o) => {
    const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
    if (!withMat.material) return;
    for (const mat of [withMat.material].flat()) {
      if (!mat) continue;
      for (const val of Object.values(mat)) {
        if (val instanceof THREE.Texture) textures.add(val);
      }
      if (mat instanceof THREE.ShaderMaterial) {
        for (const uniform of Object.values(mat.uniforms)) {
          if (uniform?.value instanceof THREE.Texture) textures.add(uniform.value);
        }
      }
    }
  });
  return textures;
}

function stripSharedUserData(resource: { userData?: Record<string, unknown> }): void {
  const nextUserData = { ...resource.userData };
  delete nextUserData.shared;
  delete nextUserData.cached;
  resource.userData = nextUserData;
}

function cloneIsolatedUnshared(template: THREE.Object3D): THREE.Object3D {
  const root = clone(template);
  const clonedGeos = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const clonedMats = new Map<THREE.Material, THREE.Material>();
  const clonedTexs = new Map<THREE.Texture, THREE.Texture>();
  const cloneTex = (tex: THREE.Texture): THREE.Texture => {
    const prev = clonedTexs.get(tex);
    if (prev) return prev;
    const copy = tex.clone();
    stripSharedUserData(copy);
    trackEvictedTextureBitmap(copy);
    clonedTexs.set(tex, copy);
    return copy;
  };
  const cloneMat = (m: THREE.Material): THREE.Material => {
    const prev = clonedMats.get(m);
    if (prev) return prev;
    const copy = m.clone();
    stripSharedUserData(copy);
    const rec = copy as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(rec)) {
      if (v instanceof THREE.Texture) rec[k] = cloneTex(v);
    }
    if (copy instanceof THREE.ShaderMaterial) {
      for (const uniform of Object.values(copy.uniforms)) {
        if (uniform?.value instanceof THREE.Texture) {
          uniform.value = cloneTex(uniform.value);
        }
      }
    }
    clonedMats.set(m, copy);
    return copy;
  };
  root.traverse((o) => {
    const withGeo = o as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (withGeo.geometry) {
      let g = clonedGeos.get(withGeo.geometry);
      if (!g) {
        g = withGeo.geometry.clone();
        stripSharedUserData(g);
        clonedGeos.set(withGeo.geometry, g);
      }
      withGeo.geometry = g;
    }
    const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
    if (!withMat.material) return;
    if (Array.isArray(withMat.material)) {
      withMat.material = withMat.material.map(cloneMat);
    } else {
      withMat.material = cloneMat(withMat.material);
    }
  });
  return root;
}

function markSharedModelResources(root: THREE.Object3D): void {
  root.traverse((o) => {
    const withGeo = o as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (withGeo.geometry) {
      withGeo.geometry.userData = { ...withGeo.geometry.userData, shared: true };
    }
    const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
    if (!withMat.material) return;
    for (const mat of [withMat.material].flat()) {
      if (!mat) continue;
      for (const val of Object.values(mat)) {
        if (val instanceof THREE.Texture) {
          val.userData = { ...val.userData, shared: true };
        }
      }
      if (mat instanceof THREE.ShaderMaterial) {
        for (const uniform of Object.values(mat.uniforms)) {
          if (uniform?.value instanceof THREE.Texture) {
            uniform.value.userData = { ...uniform.value.userData, shared: true };
          }
        }
      }
    }
  });
}

function collectProtectedResources(templates: Iterable<THREE.Object3D>): {
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
  textures: Set<THREE.Texture>;
  skeletons: Set<THREE.Skeleton>;
  images: Set<unknown>;
} {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  const images = new Set<unknown>();
  for (const root of templates) {
    root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh && o.skeleton) skeletons.add(o.skeleton);
      const withGeo = o as THREE.Object3D & { geometry?: THREE.BufferGeometry };
      if (withGeo.geometry) geometries.add(withGeo.geometry);
      const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
      if (!withMat.material) return;
      for (const mat of [withMat.material].flat()) {
        if (!mat) continue;
        materials.add(mat);
        for (const val of Object.values(mat)) {
          if (val instanceof THREE.Texture) {
            textures.add(val);
            addTextureImages(val, images);
          }
        }
        if (mat instanceof THREE.ShaderMaterial) {
          for (const uniform of Object.values(mat.uniforms)) {
            if (uniform?.value instanceof THREE.Texture) {
              textures.add(uniform.value);
              addTextureImages(uniform.value, images);
            }
          }
        }
      }
    });
  }
  return { geometries, materials, textures, skeletons, images };
}

function disposeCachedModels(
  templates: readonly THREE.Object3D[],
  opts?: {
    skipShared?: boolean;
    skipGeometries?: ReadonlySet<THREE.BufferGeometry>;
    skipMaterials?: ReadonlySet<THREE.Material>;
    skipTextures?: ReadonlySet<THREE.Texture>;
    skipSkeletons?: ReadonlySet<THREE.Skeleton>;
    closeBitmaps?: boolean;
    skipImages?: ReadonlySet<unknown>;
  },
): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  const skipShared = opts?.skipShared === true;
  const skipGeometries = opts?.skipGeometries;
  const skipMaterials = opts?.skipMaterials;
  const skipTextures = opts?.skipTextures;
  const skipSkeletons = opts?.skipSkeletons;
  const closeBitmaps = opts?.closeBitmaps === true;
  const protectedImages = closeBitmaps ? new Set<unknown>(opts?.skipImages) : null;

  const visitTexture = (tex: THREE.Texture) => {
    if (
      (!skipShared || (!tex.userData?.shared && !tex.userData?.cached)) &&
      !skipTextures?.has(tex)
    ) {
      textures.add(tex);
    } else if (protectedImages) {
      addTextureImages(tex, protectedImages);
    }
  };

  for (const root of templates) {
    root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh && o.skeleton && !skipSkeletons?.has(o.skeleton)) {
        skeletons.add(o.skeleton);
      }
      const withGeo = o as THREE.Object3D & { geometry?: THREE.BufferGeometry };
      if (
        withGeo.geometry &&
        (!skipShared || (!withGeo.geometry.userData?.shared && !withGeo.geometry.userData?.cached)) &&
        !skipGeometries?.has(withGeo.geometry)
      ) {
        geometries.add(withGeo.geometry);
      }
      const withMat = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
      if (!withMat.material) return;
      for (const mat of [withMat.material].flat()) {
        if (!mat) continue;
        if (
          (!skipShared || (!mat.userData?.shared && !mat.userData?.cached)) &&
          !skipMaterials?.has(mat)
        ) {
          materials.add(mat);
        }
        for (const val of Object.values(mat)) {
          if (val instanceof THREE.Texture) visitTexture(val);
        }
        if (mat instanceof THREE.ShaderMaterial) {
          for (const uniform of Object.values(mat.uniforms)) {
            if (uniform?.value instanceof THREE.Texture) visitTexture(uniform.value);
          }
        }
      }
    });
  }

  for (const skel of skeletons) skel.dispose();
  for (const geo of geometries) geo.dispose();
  for (const tex of textures) tex.dispose();
  if (closeBitmaps && protectedImages) {
    const closedImages = new Set<unknown>();
    for (const tex of textures) {
      const img = (tex.source?.data ?? tex.image) as { close?: () => void } | null | undefined;
      if (
        img &&
        typeof img.close === "function" &&
        !protectedImages.has(img) &&
        !closedImages.has(img)
      ) {
        closedImages.add(img);
        img.close();
      }
    }
  }
  for (const mat of materials) mat.dispose();
}

function disposeEvictedSlotTemplate(slot: ModelCacheSlot, template: THREE.Object3D): void {
  deferredEvictedSlots.delete(slot);
  const protectedTemplates: THREE.Object3D[] = Array.from(resolvedModelTemplates);
  for (const other of deferredEvictedSlots) {
    if (other.template) protectedTemplates.push(other.template);
  }
  const { geometries, textures } = collectProtectedResources(protectedTemplates);
  disposeCachedModels([template], { skipGeometries: geometries, skipTextures: textures });
}

export function releaseModelCache(): void {
  modelCacheGen++;
  const deferredTemplates = new Set<THREE.Object3D>();
  for (const slot of [...models.values(), ...processedModels.values()]) {
    slot.cached = false;
    if (slot.template && slot.waiters > 0) {
      deferredEvictedSlots.add(slot);
      deferredTemplates.add(slot.template);
    }
  }
  for (const slot of deferredEvictedSlots) {
    if (slot.template) deferredTemplates.add(slot.template);
  }
  models.clear();
  processedModels.clear();
  const immediateTemplates: THREE.Object3D[] = [];
  for (const tpl of resolvedModelTemplates) {
    if (!deferredTemplates.has(tpl)) immediateTemplates.push(tpl);
  }
  resolvedModelTemplates.clear();
  if (immediateTemplates.length > 0) {
    const { geometries, textures, images } = collectProtectedResources(deferredTemplates);
    for (const activeImg of activeEvictedModelBitmaps) images.add(activeImg);
    disposeCachedModels(immediateTemplates, {
      skipGeometries: geometries,
      skipTextures: textures,
      closeBitmaps: true,
      skipImages: images,
    });
  }
}

function canonicalSanitizeKey(sanitize: boolean | SanitizeMaterialsOptions | undefined): string {
  if (!sanitize) return "0";
  if (sanitize === true) return "1";
  const entries = Object.entries(sanitize)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.length === 0 ? "1" : JSON.stringify(entries);
}

const isLowerLod = (o: THREE.Object3D) =>
  typeof o.userData.lod?.index === "number" && o.userData.lod.index > 0;

const lodOf = (o: THREE.Object3D): number =>
  o.userData.lod?.index ?? (o.parent ? lodOf(o.parent) : 0);

const hasPrimaryMesh = (o: THREE.Object3D): boolean => {
  if (isLowerLod(o)) return false;
  return o instanceof THREE.Mesh || o.children.some(hasPrimaryMesh);
};

const DEFAULT_FLOAT_ATTRS = ["position", "normal", "tangent", "uv", "uv1"] as const;

export function toFloatAttributes(
  geometry: THREE.BufferGeometry,
  names: readonly string[] = DEFAULT_FLOAT_ATTRS,
): THREE.BufferGeometry {
  for (const name of names) {
    const attr = geometry.getAttribute(name);
    if (!attr) continue;
    const isDirectFloat32 =
      attr instanceof THREE.BufferAttribute &&
      !(attr instanceof THREE.InterleavedBufferAttribute) &&
      attr.array instanceof Float32Array &&
      !attr.normalized;
    if (isDirectFloat32) continue;
    const itemSize = attr.itemSize;
    const count = attr.count;
    const out = new Float32Array(count * itemSize);
    for (let i = 0; i < count; i++) {
      const base = i * itemSize;
      if (itemSize >= 1) out[base] = attr.getX(i);
      if (itemSize >= 2) out[base + 1] = attr.getY(i);
      if (itemSize >= 3) out[base + 2] = attr.getZ(i);
      if (itemSize >= 4) out[base + 3] = attr.getW(i);
    }
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(out, itemSize));
  }
  return geometry;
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

  const raw = (texture.source.data ?? texture.image) as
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

  const drawable = (texture.source.data ?? texture.image) as
    | (CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number })
    | null
    | undefined;
  const w = drawable?.naturalWidth ?? drawable?.width ?? 0;
  const h = drawable?.naturalHeight ?? drawable?.height ?? 0;
  if (!drawable || w <= 0 || h <= 0) return false;
  const canvas = createCanvas(w, h) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || typeof ctx.drawImage !== "function") return false;
  try {
    ctx.drawImage(drawable, 0, 0, w, h);
  } catch {
    return false;
  }
  const pixels = ctx.getImageData(0, 0, w, h).data;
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

const FALSE_METAL_DIELECTRIC_NAME =
  /(?:wood|bark|leaf|leaves|foliage|grass|soil|dirt|mud|sand|stone|rock|brick|plaster|concrete|cement|asphalt|fabric|cloth|leather|wool|cotton|denim|skin|flesh|hair|fur|paper|cardboard|plastic|rubber|paint|wall|floor|ground|terrain|roof|tile|clay|ceramic|terracotta)/i;
const EXPLICIT_METAL_NAME =
  /(?:steel|metal|iron|chrome|brass|copper|alumin(?:um|ium)|gold|silver|titanium|bronze|nickel|zinc|alloy)/i;

function applyRoughnessFloor(material: THREE.MeshStandardMaterial, floor: number): void {
  const clamped = Math.min(1, Math.max(0, floor));
  if (!(clamped > 0)) return;
  if (hasMaterialHook(material, "roughness-floor")) return;
  addMaterialHook(material, {
    id: "roughness-floor",
    key: "roughness-floor",
    uniforms: { uMinRoughness: { value: clamped } },
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <common>",
        "#include <common>\nuniform float uMinRoughness;",
      );
      if (shader.fragmentShader.includes("/*fs-after:roughnessmap_fragment*/")) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "/*fs-after:roughnessmap_fragment*/",
          "/*fs-after:roughnessmap_fragment*/\nroughnessFactor = max(roughnessFactor, uMinRoughness);",
        );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, uMinRoughness);",
        );
      }
    },
  });
}

export interface SanitizeMaterialsOptions {
  stripFlatEmissive?: boolean;
  maxEmissiveIntensity?: number;
  minDielectricRoughness?: number;
  maxAlbedo?: number;
  convertUnlit?: boolean;
  opaqueBlend?: boolean;
  fixFalseMetals?: boolean;
  computeMissingNormals?: boolean;
  roughnessFloor?: number;
}

export const DEFAULT_REAL_SANITIZE: Readonly<Required<Omit<SanitizeMaterialsOptions, "roughnessFloor">>> =
  Object.freeze({
    stripFlatEmissive: true,
    maxEmissiveIntensity: 2.0,
    minDielectricRoughness: 0.15,
    maxAlbedo: 0.85,
    convertUnlit: true,
    opaqueBlend: true,
    fixFalseMetals: true,
    computeMissingNormals: true,
  });

export interface MaterialSanitizeReport {
  strippedEmissive: number;
  clampedEmissiveIntensity: number;
  clampedRoughness: number;
  clampedAlbedo: number;
  convertedUnlit: number;
  fixedOpaqueBlend: number;
  fixedFalseMetals: number;
  computedNormals: number;
}

const srgbByteToLinear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;

export function sanitizeMaterials(
  root: THREE.Object3D,
  opts: SanitizeMaterialsOptions = {},
): MaterialSanitizeReport {
  const stripFlatEmissive = opts.stripFlatEmissive ?? true;
  const maxEmissiveIntensity = opts.maxEmissiveIntensity ?? 2.0;
  const minDielectricRoughness = opts.minDielectricRoughness ?? 0.15;
  const maxAlbedoLinear =
    opts.maxAlbedo !== undefined && Number.isFinite(opts.maxAlbedo)
      ? srgbByteToLinear(Math.min(1, Math.max(0, opts.maxAlbedo)))
      : undefined;
  const convertUnlit = opts.convertUnlit ?? false;
  const fixOpaqueBlend = opts.opaqueBlend ?? true;
  const autoFixFalseMetals = opts.fixFalseMetals ?? true;
  const computeMissingNormals = opts.computeMissingNormals ?? true;
  const roughnessFloor =
    typeof opts.roughnessFloor === "number" && Number.isFinite(opts.roughnessFloor)
      ? Math.min(1, Math.max(0, opts.roughnessFloor))
      : 0;
  const report: MaterialSanitizeReport = {
    strippedEmissive: 0,
    clampedEmissiveIntensity: 0,
    clampedRoughness: 0,
    clampedAlbedo: 0,
    convertedUnlit: 0,
    fixedOpaqueBlend: 0,
    fixedFalseMetals: 0,
    computedNormals: 0,
  };
  const rgbaVertexColorMats = new Set<THREE.Material>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const colorAttr = o.geometry?.getAttribute("color");
    if (colorAttr && colorAttr.itemSize === 4) {
      for (const m of [o.material].flat()) {
        if (m) rgbaVertexColorMats.add(m);
      }
    }
  });
  const seen = new Map<THREE.Material, THREE.Material>();

  const sanitizeOne = (mat: THREE.Material): THREE.Material => {
    const prev = seen.get(mat);
    if (prev) return prev;
    if (
      fixOpaqueBlend &&
      mat.transparent &&
      mat.opacity >= 0.999 &&
      mat.blending === THREE.NormalBlending &&
      !(mat as { alphaMap?: THREE.Texture | null }).alphaMap &&
      !(mat instanceof THREE.MeshPhysicalMaterial && mat.transmission > 0) &&
      !(mat.vertexColors && rgbaVertexColorMats.has(mat))
    ) {
      const map = (mat as { map?: THREE.Texture | null }).map ?? null;
      if (!map || isConstantOpaqueAlphaTexture(map)) {
        mat.transparent = false;
        mat.depthWrite = true;
        mat.needsUpdate = true;
        report.fixedOpaqueBlend++;
      }
    }
    if (convertUnlit && mat instanceof THREE.MeshBasicMaterial && !mat.transparent) {
      const std = new THREE.MeshStandardMaterial({
        name: mat.name,
        color: mat.color.clone(),
        map: mat.map,
        alphaMap: mat.alphaMap,
        side: mat.side,
        roughness: Math.max(0.7, minDielectricRoughness),
        metalness: 0,
      });
      if (maxAlbedoLinear !== undefined && !std.map) {
        const peak = Math.max(std.color.r, std.color.g, std.color.b);
        if (peak > maxAlbedoLinear) {
          std.color.multiplyScalar(maxAlbedoLinear / peak);
          report.clampedAlbedo++;
        }
      }
      if (roughnessFloor > 0) applyRoughnessFloor(std, roughnessFloor);
      seen.set(mat, std);
      seen.set(std, std);
      mat.dispose();
      report.convertedUnlit++;
      return std;
    }
    seen.set(mat, mat);
    if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;

    const hasEmissiveColor = mat.emissive.r > 1e-4 || mat.emissive.g > 1e-4 || mat.emissive.b > 1e-4;
    if (stripFlatEmissive && hasEmissiveColor && !mat.emissiveMap) {
      mat.emissive.setRGB(0, 0, 0);
      mat.emissiveIntensity = 0;
      report.strippedEmissive++;
    } else if (
      hasEmissiveColor &&
      Number.isFinite(maxEmissiveIntensity) &&
      mat.emissiveIntensity > maxEmissiveIntensity
    ) {
      mat.emissiveIntensity = Math.max(0, maxEmissiveIntensity);
      report.clampedEmissiveIntensity++;
    }

    if (
      autoFixFalseMetals &&
      mat.metalness >= 0.9 &&
      !mat.metalnessMap &&
      !mat.roughnessMap &&
      !EXPLICIT_METAL_NAME.test(mat.name) &&
      ((mat.map !== null && mat.roughness >= 0.55) || FALSE_METAL_DIELECTRIC_NAME.test(mat.name))
    ) {
      mat.metalness = 0;
      mat.roughness = Math.max(mat.roughness, 0.75);
      report.fixedFalseMetals++;
    }

    if (mat.metalness < 0.5 && mat.roughness < minDielectricRoughness) {
      mat.roughness = minDielectricRoughness;
      report.clampedRoughness++;
    }

    if (roughnessFloor > 0 && mat.metalness < 0.5) {
      applyRoughnessFloor(mat, roughnessFloor);
    }

    if (maxAlbedoLinear !== undefined && !mat.map) {
      const peak = Math.max(mat.color.r, mat.color.g, mat.color.b);
      if (peak > maxAlbedoLinear) {
        mat.color.multiplyScalar(maxAlbedoLinear / peak);
        report.clampedAlbedo++;
      }
    }
    return mat;
  };

  const seenGeos = new Set<THREE.BufferGeometry>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (
      computeMissingNormals &&
      o.geometry &&
      !seenGeos.has(o.geometry) &&
      o.geometry.getAttribute("position") &&
      !o.geometry.getAttribute("normal")
    ) {
      seenGeos.add(o.geometry);
      o.geometry.computeVertexNormals();
      report.computedNormals++;
    }
    if (Array.isArray(o.material)) {
      o.material = o.material.map(sanitizeOne);
    } else if (o.material) {
      o.material = sanitizeOne(o.material);
    }
  });
  return report;
}

const CAP_DATA_MAPS = new Set([
  "aoMap",
  "roughnessMap",
  "metalnessMap",
  "specularIntensityMap",
  "bumpMap",
  "displacementMap",
]);
const scaledSources = new WeakMap<THREE.Texture["source"], Map<number, THREE.Texture["source"]>>();

function downscaleSource(
  texture: THREE.Texture,
  maxDim: number,
): THREE.Texture["source"] | null {
  if (
    !Number.isFinite(maxDim) ||
    maxDim <= 0 ||
    texture.isRenderTargetTexture ||
    texture instanceof THREE.DataTexture ||
    texture instanceof THREE.CompressedTexture
  ) {
    return null;
  }
  const image = texture.source.data as
    | (CanvasImageSource & { width?: number; height?: number })
    | null
    | undefined;
  const w = image?.width ?? 0;
  const h = image?.height ?? 0;
  if (!image || w <= 0 || h <= 0 || Math.max(w, h) <= maxDim) return null;
  const cap = Math.max(1, Math.round(maxDim));
  let bySize = scaledSources.get(texture.source);
  if (!bySize) {
    bySize = new Map();
    scaledSources.set(texture.source, bySize);
  }
  const cached = bySize.get(cap);
  if (cached) return cached;
  const k = cap / Math.max(w, h);
  const tw = Math.max(1, Math.round(w * k));
  const th = Math.max(1, Math.round(h * k));
  let canvas: OffscreenCanvas | HTMLCanvasElement | ReturnType<typeof createCanvas>;
  if (typeof OffscreenCanvas !== "undefined") {
    canvas = new OffscreenCanvas(tw, th);
  } else if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const el = document.createElement("canvas");
    el.width = tw;
    el.height = th;
    canvas = el;
  } else {
    canvas = createCanvas(tw, th);
  }
  const ctx = (canvas as OffscreenCanvas | HTMLCanvasElement).getContext("2d", {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;
  if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, tw, th);
  const nextSource = new THREE.TextureSource(canvas);
  bySize.set(cap, nextSource);
  return nextSource;
}

export function capTextures<T extends THREE.Object3D>(
  root: T,
  maxDim: number,
  which: "all" | "data" = "all",
): T {
  if (!Number.isFinite(maxDim) || maxDim <= 0) return root;
  const clonedTextures = new Map<THREE.Texture, THREE.Texture>();
  const capOne = (tex: THREE.Texture): THREE.Texture => {
    const prev = clonedTextures.get(tex);
    if (prev) return prev;
    const nextSource = downscaleSource(tex, maxDim);
    if (!nextSource) {
      clonedTextures.set(tex, tex);
      return tex;
    }
    const next = tex.clone();
    const nextUserData = { ...next.userData };
    delete nextUserData.shared;
    delete nextUserData.cached;
    next.userData = nextUserData;
    next.source = nextSource;
    next.needsUpdate = true;
    clonedTextures.set(tex, next);
    return next;
  };
  const seenMats = new Set<THREE.Material>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const mat of [o.material].flat()) {
      if (!mat || seenMats.has(mat)) continue;
      seenMats.add(mat);
      const rec = mat as unknown as Record<string, unknown>;
      for (const [key, val] of Object.entries(rec)) {
        if (!(val instanceof THREE.Texture)) continue;
        if (which === "data" && !CAP_DATA_MAPS.has(key)) continue;
        const capped = capOne(val);
        if (capped !== val) rec[key] = capped;
      }
    }
  });
  return root;
}

function capAndDisposeSupersededTextures(
  root: THREE.Object3D,
  maxTex: number,
  closeReplacedBitmaps = false,
): void {
  const beforeTextures = collectModelTextures(root);
  capTextures(root, maxTex);
  const afterTextures = collectModelTextures(root);
  const afterImages = closeReplacedBitmaps ? new Set<unknown>() : null;
  if (afterImages) {
    for (const tex of afterTextures) {
      if (tex.source?.data) afterImages.add(tex.source.data);
      if (tex.image) afterImages.add(tex.image);
    }
  }
  const closedImages = closeReplacedBitmaps ? new Set<unknown>() : null;
  for (const tex of beforeTextures) {
    if (afterTextures.has(tex) || tex.userData?.shared || tex.userData?.cached) continue;
    tex.dispose();
    if (afterImages && closedImages) {
      const img = (tex.source?.data ?? tex.image) as { close?: () => void } | null | undefined;
      if (
        img &&
        typeof img.close === "function" &&
        !afterImages.has(img) &&
        !closedImages.has(img)
      ) {
        closedImages.add(img);
        img.close();
      }
    }
  }
}

export interface LoadModelOptions {
  name?: string;
  sanitize?: boolean | SanitizeMaterialsOptions;
  maxTextureSize?: number;
  cache?: boolean;
  dequantize?: boolean;
  lod?: number | "all";
}

function loadBaseGltf(url: string, lod: number | "all"): Promise<THREE.Object3D> {
  return retryLoad(() => gltf.loadAsync(url)).then(({ scene, animations }) => {
    scene.animations = animations;
    const dropped: THREE.Object3D[] = [];
    const keepPrimaryOnly = lod === 0 && scene.children.some(hasPrimaryMesh);
    let kept = 0;
    scene.traverse((o) => {
      if (keepPrimaryOnly && isLowerLod(o)) dropped.push(o);
      if (!(o instanceof THREE.Mesh)) return;
      if (typeof lod === "number" && lod > 0 && lodOf(o) !== lod) dropped.push(o);
      else kept++;
      if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
      o.castShadow = o.receiveShadow = true;
      for (const m of [o.material].flat())
        for (const v of Object.values(m))
          if (v instanceof THREE.Texture) v.anisotropy = ANISOTROPY;
    });
    for (const o of dropped) o.removeFromParent();
    if (typeof lod === "number" && lod > 0 && !kept) throw new Error(`${url} has no LOD${lod}`);
    if (dropped.length > 0) {
      const { geometries, materials, textures, skeletons, images } = collectProtectedResources([
        scene,
      ]);
      disposeCachedModels(dropped, {
        skipGeometries: geometries,
        skipMaterials: materials,
        skipTextures: textures,
        skipSkeletons: skeletons,
        closeBitmaps: true,
        skipImages: images,
      });
    }
    return scene;
  });
}

export async function loadModel(
  url: string,
  nameOrOpts: string | LoadModelOptions = url.split("/").pop()!,
  extraOpts?: LoadModelOptions,
) {
  const opts: LoadModelOptions =
    typeof nameOrOpts === "string" ? { name: nameOrOpts, ...extraOpts } : nameOrOpts;
  const name = opts.name ?? url.split("/").pop()!;
  const maxTex =
    typeof opts.maxTextureSize === "number" && Number.isFinite(opts.maxTextureSize) && opts.maxTextureSize > 0
      ? Math.round(opts.maxTextureSize)
      : 0;
  const lod = opts.lod ?? 0;
  if (opts.cache === false) {
    const root = await loadBaseGltf(url, lod);
    if (opts.dequantize) {
      root.traverse((o) => {
        if (o instanceof THREE.Mesh && o.geometry) toFloatAttributes(o.geometry);
      });
    }
    if (opts.sanitize) sanitizeMaterials(root, opts.sanitize === true ? {} : opts.sanitize);
    if (maxTex > 0) capAndDisposeSupersededTextures(root, maxTex, true);
    root.name = name;
    return root;
  }
  const gen = modelCacheGen;
  const key = lod === 0 ? url : `${url}#lod=${lod}`;
  let baseSlot = models.get(key);
  if (!baseSlot) {
    const slot: ModelCacheSlot = {
      promise: null as unknown as Promise<THREE.Object3D>,
      cached: false,
      waiters: 0,
      totalWaiters: 0,
      claimed: false,
    };
    slot.promise = loadBaseGltf(url, lod)
      .then((scene) => {
        if (gen === modelCacheGen && models.get(key) === slot) {
          markSharedModelResources(scene);
          resolvedModelTemplates.add(scene);
          slot.template = scene;
          slot.cached = true;
        } else if (slot.totalWaiters > 1) {
          slot.template = scene;
          deferredEvictedSlots.add(slot);
        }
        return scene;
      })
      .catch((e) => {
        if (models.get(key) === slot) models.delete(key);
        throw e;
      });
    models.set(key, slot);
    baseSlot = slot;
  }
  const cloneMaterialsOn = (objRoot: THREE.Object3D) => {
    const cloned = new Map<THREE.Material, THREE.Material>();
    const cloneOne = (m: THREE.Material): THREE.Material => {
      const prev = cloned.get(m);
      if (prev) return prev;
      const copy = m.clone();
      cloned.set(m, copy);
      return copy;
    };
    objRoot.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (Array.isArray(o.material)) o.material = o.material.map(cloneOne);
      else if (o.material) o.material = cloneOne(o.material);
    });
  };
  let activeSlot: ModelCacheSlot;
  if (opts.sanitize || maxTex > 0) {
    const procKey = `${key}\0${canonicalSanitizeKey(opts.sanitize)}\0${maxTex}`;
    let procSlot = processedModels.get(procKey);
    if (!procSlot) {
      const targetBaseSlot = baseSlot;
      targetBaseSlot.waiters++;
      targetBaseSlot.totalWaiters++;
      let baseWaiterReleased = false;
      const releaseBaseWaiter = () => {
        if (baseWaiterReleased) return;
        baseWaiterReleased = true;
        targetBaseSlot.waiters--;
      };
      const slot: ModelCacheSlot = {
        promise: null as unknown as Promise<THREE.Object3D>,
        cached: false,
        waiters: 0,
        totalWaiters: 0,
        claimed: false,
      };
      slot.promise = targetBaseSlot.promise
        .then((base) => {
          try {
            const takeBaseDirectly =
              !targetBaseSlot.cached &&
              !targetBaseSlot.claimed &&
              !targetBaseSlot.template &&
              targetBaseSlot.totalWaiters === 1;
            const ownsBaseTextures = takeBaseDirectly || !targetBaseSlot.cached;
            let copyRoot: THREE.Object3D;
            if (takeBaseDirectly) {
              targetBaseSlot.claimed = true;
              copyRoot = base;
              trackEvictedModelBitmaps(copyRoot);
            } else if (!targetBaseSlot.cached) {
              copyRoot = cloneIsolatedUnshared(base);
              if (targetBaseSlot.waiters === 1) {
                disposeEvictedSlotTemplate(targetBaseSlot, base);
              }
            } else {
              copyRoot = clone(base);
              cloneMaterialsOn(copyRoot);
            }
            try {
              if (opts.sanitize) {
                sanitizeMaterials(copyRoot, opts.sanitize === true ? {} : opts.sanitize);
              }
              if (maxTex > 0) {
                if (ownsBaseTextures) {
                  capAndDisposeSupersededTextures(copyRoot, maxTex, false);
                } else {
                  capTextures(copyRoot, maxTex);
                }
              }
              if (gen === modelCacheGen && processedModels.get(procKey) === slot) {
                markSharedModelResources(copyRoot);
                resolvedModelTemplates.add(copyRoot);
                slot.template = copyRoot;
                slot.cached = true;
              } else if (slot.totalWaiters > 1) {
                slot.template = copyRoot;
                deferredEvictedSlots.add(slot);
              }
              return copyRoot;
            } catch (err) {
              disposeCachedModels([copyRoot], { skipShared: !ownsBaseTextures });
              throw err;
            }
          } finally {
            releaseBaseWaiter();
          }
        })
        .catch((e) => {
          releaseBaseWaiter();
          if (processedModels.get(procKey) === slot) processedModels.delete(procKey);
          throw e;
        });
      processedModels.set(procKey, slot);
      procSlot = slot;
    }
    activeSlot = procSlot;
  } else {
    activeSlot = baseSlot;
  }
  activeSlot.waiters++;
  activeSlot.totalWaiters++;
  let root: THREE.Object3D;
  let ownsUnsharedGeometry = false;
  try {
    const template = await activeSlot.promise;
    if (
      !activeSlot.cached &&
      !activeSlot.claimed &&
      !activeSlot.template &&
      activeSlot.totalWaiters === 1
    ) {
      activeSlot.claimed = true;
      root = template;
      ownsUnsharedGeometry = true;
      trackEvictedModelBitmaps(root);
    } else if (!activeSlot.cached) {
      root = cloneIsolatedUnshared(template);
      ownsUnsharedGeometry = true;
      if (activeSlot.waiters === 1) {
        disposeEvictedSlotTemplate(activeSlot, template);
      }
    } else {
      root = clone(template);
      cloneMaterialsOn(root);
    }
  } finally {
    activeSlot.waiters--;
  }
  if (opts.dequantize) {
    if (ownsUnsharedGeometry) {
      const seenGeos = new Set<THREE.BufferGeometry>();
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.geometry || seenGeos.has(o.geometry)) return;
        seenGeos.add(o.geometry);
        toFloatAttributes(o.geometry);
      });
    } else {
      const clonedGeos = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.geometry) return;
        let g = clonedGeos.get(o.geometry);
        if (!g) {
          g = toFloatAttributes(o.geometry.clone());
          stripSharedUserData(g);
          clonedGeos.set(o.geometry, g);
        }
        o.geometry = g;
      });
    }
  }
  root.name = name;
  return root;
}

export interface PickPartOptions {
  centerXZ?: boolean;
}

const hasMesh = (o: THREE.Object3D): boolean => o instanceof THREE.Mesh || o.children.some(hasMesh);

function meshPartNames(model: THREE.Object3D): string[] {
  const available: string[] = [];
  const seen = new Set<string>();
  model.traverse((o) => {
    if (o === model || !o.name || o instanceof THREE.Bone || seen.has(o.name)) return;
    if (hasMesh(o)) {
      seen.add(o.name);
      available.push(o.name);
    }
  });
  return available;
}

export function pickPart(
  model: THREE.Object3D,
  name: string,
  options: PickPartOptions = {},
): THREE.Group {
  const part =
    model.getObjectByName(name) ??
    model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name));
  if (!part) {
    const available = meshPartNames(model);
    throw new Error(
      available.length
        ? `${model.name || "model"} has no part "${name}"; available parts: ${available.join(", ")}`
        : `${model.name || "model"} has no part "${name}" (no named mesh parts found)`,
    );
  }
  if (!hasMesh(part)) {
    const available = meshPartNames(model);
    throw new Error(
      available.length
        ? `${model.name || "model"} part "${name}" has no mesh geometry; available parts: ${available.join(", ")}`
        : `${model.name || "model"} part "${name}" has no mesh geometry (no named mesh parts found)`,
    );
  }
  const descendants = new Set<THREE.Object3D>();
  part.traverse((o) => descendants.add(o));
  let externalSkinned = false;
  part.traverse((o) => {
    if (externalSkinned || !(o instanceof THREE.SkinnedMesh)) return;
    const bones = o.skeleton?.bones ?? [];
    if (bones.some((bone) => !bone || !descendants.has(bone))) externalSkinned = true;
  });
  if (externalSkinned) {
    throw new Error(
      `${model.name || "model"} part "${name}" is skinned to bones outside "${name}" (sibling rig); use the whole loadModel(...) instead, or clone the full model and hide sibling meshes`,
    );
  }
  const { centerXZ = true } = options;
  model.updateMatrixWorld(true);
  const copy = clone(part);
  const rel = model.matrixWorld.clone().invert().multiply(part.matrixWorld);
  rel.decompose(copy.position, copy.quaternion, copy.scale);
  copy.updateMatrix();
  const wrapper = new THREE.Group();
  wrapper.name = part.name;
  wrapper.add(copy);
  const clips = model.animations?.length ? model.animations : part.animations;
  if (clips?.length) wrapper.animations = [...clips];
  if (centerXZ) {
    wrapper.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(wrapper, true);
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      copy.position.x -= center.x;
      copy.position.z -= center.z;
    }
  }
  return wrapper;
}

export function standModel(model: THREE.Object3D, heightMetres: number) {
  if (!Number.isFinite(heightMetres) || heightMetres <= 0)
    throw new Error(
      `${model.name || "model"} target height must be a positive finite number, got ${heightMetres}`,
    );
  model.updateMatrixWorld(true);
  const measured = new THREE.Box3().setFromObject(model, true);
  if (measured.isEmpty()) throw new Error(`${model.name || "model"} has no geometry to measure`);
  const measuredHeight = measured.getSize(new THREE.Vector3()).y;
  if (!(measuredHeight > 1e-6))
    throw new Error(
      `${model.name || "model"} is flat (height ${measuredHeight} m) and cannot be scaled to ${heightMetres} m`,
    );
  const footprint = new THREE.Group();
  footprint.name = model.name;
  footprint.animations = [...model.animations];
  const hadParent = Boolean(model.parent);
  if (hadParent) {
    footprint.attach(model);
    footprint.updateMatrixWorld(true);
  } else {
    footprint.add(model);
  }
  const box = hadParent ? new THREE.Box3().setFromObject(footprint, true) : measured;
  const height = box.getSize(new THREE.Vector3()).y;
  const scale = heightMetres / height;
  const centre = box.getCenter(new THREE.Vector3());
  model.scale.multiplyScalar(scale);
  model.position.sub(new THREE.Vector3(centre.x, box.min.y, centre.z)).multiplyScalar(scale);
  return footprint;
}

export interface ScatterOptions {
  count: number;
  radius: number;
  at?: [number, number];
  seed?: number;
  scale?: [number, number];
  groundAt?: (x: number, z: number) => number;
  variants?: boolean;
}

export function scatterModel(model: THREE.Object3D, options: ScatterOptions) {
  const {
    count,
    radius,
    at = [0, 0],
    seed = 1,
    scale = [0.8, 1.2],
    groundAt,
    variants = false,
  } = options;
  const random = mulberry32(seed);
  const spots = Array.from({ length: count }, () => {
    const r = radius * Math.sqrt(random());
    const a = random() * Math.PI * 2;
    const x = at[0] + r * Math.cos(a);
    const z = at[1] + r * Math.sin(a);
    return new THREE.Matrix4().compose(
      new THREE.Vector3(x, groundAt?.(x, z) ?? 0, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), random() * Math.PI * 2),
      new THREE.Vector3().setScalar(THREE.MathUtils.lerp(scale[0], scale[1], random())),
    );
  });
  const meshesOf = (root: THREE.Object3D) => {
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o instanceof THREE.SkinnedMesh)
        throw new Error(
          `${o.name} is skinned: scatterModel takes still models, clone people instead`,
        );
      meshes.push(o);
    });
    return meshes;
  };
  const variantPieces = variants
    ? model.children
        .map((piece) => [piece, meshesOf(piece)] as const)
        .filter(([, meshes]) => meshes.length > 0)
    : [];
  if (variants && !variantPieces.length)
    throw new Error(`${model.name} has no pieces to pick variants from`);
  const pieces: [THREE.Object3D, THREE.Mesh[], THREE.Matrix4[]][] = variants
    ? variantPieces.map(([piece, meshes], k, all) => [
        piece,
        meshes,
        spots.filter((_, i) => i % all.length === k),
      ])
    : [[model, meshesOf(model), spots]];
  model.updateMatrixWorld(true);
  const toModel = new THREE.Matrix4()
    .compose(new THREE.Vector3(), model.quaternion, model.scale)
    .multiply(model.matrixWorld.clone().invert());
  const field = new THREE.Group();
  field.name = `${model.name} field`;
  const part = new THREE.Matrix4();
  const centerShift = new THREE.Matrix4();
  const pieceBox = new THREE.Box3();
  const pieceCenter = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  for (const [, meshes, planted] of pieces) {
    if (!planted.length) continue;
    centerShift.identity();
    if (variants && meshes.length) {
      pieceBox.makeEmpty();
      for (const o of meshes) {
        part.multiplyMatrices(toModel, o.matrixWorld);
        const pos = o.geometry.getAttribute("position");
        if (!pos) continue;
        for (let i = 0; i < pos.count; i++) {
          vertex.fromBufferAttribute(pos, i).applyMatrix4(part);
          pieceBox.expandByPoint(vertex);
        }
      }
      if (!pieceBox.isEmpty()) {
        pieceBox.getCenter(pieceCenter);
        centerShift.makeTranslation(-pieceCenter.x, 0, -pieceCenter.z);
      }
    }
    for (const o of meshes) {
      part.multiplyMatrices(toModel, o.matrixWorld);
      if (variants) part.premultiply(centerShift);
      const copies = new THREE.InstancedMesh(o.geometry, o.material, planted.length);
      copies.name = o.name;
      copies.castShadow = o.castShadow;
      copies.receiveShadow = o.receiveShadow;
      planted.forEach((spot, i) => copies.setMatrixAt(i, spot.clone().multiply(part)));
      copies.computeBoundingSphere();
      field.add(copies);
    }
  }
  return field;
}

const BACKDROP_DRAWS_BEFORE_ANY_MODEL = -1;

export interface SkyOptions {
  backdrop?: "grounded" | "sphere" | "none";
  cameraHeight?: number;
  groundRadius?: number;
  rotationDeg?: number;
  sun?: "auto" | "sky" | "key";
  groundBounce?: boolean | THREE.ColorRepresentation;
  keepEquirect?: boolean;
  keepLightEquirect?: boolean;
  lightEquirectMaxWidth?: number;
}

const DARK_GROUND_LUMA = 0.002;

function downsampleFloatEquirect(
  data: Float32Array,
  width: number,
  height: number,
  maxWidth: number,
): { data: Float32Array; width: number; height: number } {
  const dstW = Math.max(1, Math.min(width, Math.round(maxWidth)));
  if (dstW >= width) return { data, width, height };
  const dstH = Math.max(1, Math.round((height * dstW) / width));
  const channels = Math.max(3, Math.round(data.length / (width * height)));
  const out = new Float32Array(dstW * dstH * channels);
  const scaleX = width / dstW;
  const scaleY = height / dstH;
  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(height, Math.ceil((y + 1) * scaleY)));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(width, Math.ceil((x + 1) * scaleX)));
      const inv = 1 / ((sx1 - sx0) * (sy1 - sy0));
      let c0 = 0;
      let c1 = 0;
      let c2 = 0;
      let c3 = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const si = (sy * width + sx) * channels;
          c0 += data[si]!;
          c1 += data[si + 1]!;
          c2 += data[si + 2]!;
          if (channels > 3) c3 += data[si + 3]!;
        }
      }
      const di = (y * dstW + x) * channels;
      out[di] = c0 * inv;
      out[di + 1] = c1 * inv;
      out[di + 2] = c2 * inv;
      if (channels > 3) out[di + 3] = c3 * inv;
    }
  }
  return { data: out, width: dstW, height: dstH };
}

function applyGroundBounce(
  baseData: Float32Array,
  skyData: Float32Array,
  width: number,
  height: number,
  groundBounce: boolean | THREE.ColorRepresentation | undefined,
  inPlace = false,
): Float32Array | null {
  if (groundBounce === false || width <= 0 || height <= 0) return null;
  const channels = Math.max(3, Math.round(baseData.length / (width * height)));
  const bottomStart = Math.min(height - 1, Math.floor(height * 0.6));
  let bottomSum = 0;
  let bottomCount = 0;
  for (let row = bottomStart; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = (row * width + col) * channels;
      bottomSum += 0.2126 * baseData[i]! + 0.7152 * baseData[i + 1]! + 0.0722 * baseData[i + 2]!;
      bottomCount++;
    }
  }
  const bottomMean = bottomCount > 0 ? bottomSum / bottomCount : 0;
  if (groundBounce === undefined && bottomMean >= DARK_GROUND_LUMA) return null;

  const hTop = Math.max(0, Math.floor(height * (0.5 - 25 / 180)));
  const hBot = Math.max(hTop + 1, Math.floor(height * (0.5 - 2 / 180)));
  let hr = 0;
  let hg = 0;
  let hb = 0;
  let hCount = 0;
  for (let row = hTop; row < Math.min(height, hBot); row++) {
    for (let col = 0; col < width; col++) {
      const i = (row * width + col) * channels;
      hr += Math.min(skyData[i]!, 20);
      hg += Math.min(skyData[i + 1]!, 20);
      hb += Math.min(skyData[i + 2]!, 20);
      hCount++;
    }
  }
  if (hCount > 0) {
    hr /= hCount;
    hg /= hCount;
    hb /= hCount;
  }
  const hLuma = 0.2126 * hr + 0.7152 * hg + 0.0722 * hb;
  let br: number;
  let bg: number;
  let bb: number;
  const explicitColor = groundBounce !== undefined && typeof groundBounce !== "boolean";
  if (explicitColor) {
    const c = new THREE.Color(groundBounce);
    const scale = hLuma > 1e-4 ? hLuma * 0.38 : 0.05;
    br = c.r * scale;
    bg = c.g * scale;
    bb = c.b * scale;
  } else {
    br = 0.5 * (0.29 * hLuma) + 0.5 * (hr * 0.26);
    bg = 0.5 * (0.26 * hLuma) + 0.5 * (hg * 0.25);
    bb = 0.5 * (0.22 * hLuma) + 0.5 * (hb * 0.23);
  }

  const out = inPlace ? baseData : baseData.slice();
  const halfRow = Math.floor(height * 0.5);
  const replace = explicitColor || bottomMean < DARK_GROUND_LUMA;
  for (let row = halfRow; row < height; row++) {
    const el = (0.5 - (row + 0.5) / height) * Math.PI;
    if (el >= 0) continue;
    const u = Math.min(1, Math.max(0, -el / 0.22));
    const blend = u * u * (3 - 2 * u);
    const cosFalloff = 0.6 + 0.4 * Math.cos(el);
    const tr = br * cosFalloff;
    const tg = bg * cosFalloff;
    const tb = bb * cosFalloff;
    for (let col = 0; col < width; col++) {
      const i = (row * width + col) * channels;
      if (replace) {
        out[i] = out[i]! * (1 - blend) + tr * blend;
        out[i + 1] = out[i + 1]! * (1 - blend) + tg * blend;
        out[i + 2] = out[i + 2]! * (1 - blend) + tb * blend;
      } else {
        out[i] = Math.max(out[i]!, tr * blend);
        out[i + 1] = Math.max(out[i + 1]!, tg * blend);
        out[i + 2] = Math.max(out[i + 2]!, tb * blend);
      }
    }
  }
  return out;
}

function summarizeUpperSky(data: Float32Array, width: number, height: number): {
  average: THREE.Color;
  luminance: number;
} {
  if (width <= 0 || height <= 0 || data.length < width * height * 3) {
    return { average: new THREE.Color(1, 1, 1), luminance: 1 };
  }
  const channels = Math.max(3, Math.round(data.length / (width * height)));
  const stepY = Math.max(1, Math.min(16, Math.floor(height / 16)));
  const stepX = Math.max(1, Math.min(16, Math.floor(width / 16)));
  let r = 0;
  let g = 0;
  let b = 0;
  let weight = 0;
  const halfH = Math.max(1, Math.floor(height / 2));
  for (let row = 0; row < halfH; row += stepY) {
    const el = (0.5 - (row + 0.5) / height) * Math.PI;
    const w = Math.max(1e-4, Math.cos(el) * Math.max(0, Math.sin(el)));
    for (let col = 0; col < width; col += stepX) {
      const i = (row * width + col) * channels;
      r += Math.min(Math.max(0, data[i] ?? 0), 20) * w;
      g += Math.min(Math.max(0, data[i + 1] ?? 0), 20) * w;
      b += Math.min(Math.max(0, data[i + 2] ?? 0), 20) * w;
      weight += w;
    }
  }
  if (!(weight > 1e-8)) {
    return { average: new THREE.Color(0, 0, 0), luminance: 0 };
  }
  const ar = r / weight;
  const ag = g / weight;
  const ab = b / weight;
  const average = new THREE.Color(ar, ag, ab);
  const luminance = 0.2126 * ar + 0.7152 * ag + 0.0722 * ab;
  return { average, luminance };
}

function createHalfFloatSource(
  meta: Equirect,
  data: Float32Array,
  width = meta.width,
  height = meta.height,
) {
  return new THREE.TextureSource({ ...meta, width, height, data: halfFloats(data) });
}

function createSkyHandle(params: {
  dome: THREE.Object3D;
  envTarget: THREE.WebGLRenderTarget;
  finalEquirect: THREE.DataTexture;
  keptLightEquirect: THREE.DataTexture | undefined;
  backdrop: "grounded" | "sphere" | "none";
  rotation: number;
  sun: HdriSun;
  sunGoes: "key" | "sky";
  average: THREE.Color;
  luminance: number;
  keepEquirect: boolean;
}) {
  const {
    dome,
    envTarget,
    finalEquirect,
    keptLightEquirect,
    backdrop,
    rotation,
    sun,
    sunGoes,
    average,
    luminance,
    keepEquirect,
  } = params;
  return {
    dome,
    env: envTarget.texture,
    equirect: finalEquirect,
    lightEquirect: keptLightEquirect,
    sun,
    sunGoes,
    average,
    luminance,
    hasEquirect: keepEquirect,
    apply(scene: THREE.Scene) {
      scene.environment = envTarget.texture;
      scene.environmentRotation.set(0, rotation, 0);
      if (backdrop === "sphere") {
        scene.background = finalEquirect;
        scene.backgroundRotation.set(0, rotation, 0);
      } else if (scene.background instanceof THREE.Texture) {
        scene.background = null;
      }
      scene.add(dome);
    },
    dispose() {
      if (dome instanceof GroundedSkybox) {
        dome.geometry.dispose();
        dome.material.dispose();
      }
      envTarget.dispose();
      if (keptLightEquirect && keptLightEquirect !== finalEquirect) keptLightEquirect.dispose();
      finalEquirect.dispose();
    },
  };
}

export async function loadSky(
  renderer: THREE.WebGLRenderer,
  url: string,
  options: SkyOptions = {},
) {
  const {
    backdrop = "grounded",
    cameraHeight = 1.8,
    groundRadius = 60,
    rotationDeg = 0,
    sun: sunOption = "auto",
  } = options;
  const equirect = await retryLoad(() => unclippedHdr().loadAsync(url));
  let lightSource: THREE.DataTexture | null = null;
  let envTarget: THREE.WebGLRenderTarget | null = null;
  let keptLightEquirect: THREE.DataTexture | undefined;
  let finalEquirect: THREE.DataTexture | null = null;
  let dome: THREE.Object3D | null = null;
  try {
    const unclipped = equirect.image as Equirect;
    const keepEquirect = backdrop !== "none" || (options.keepEquirect ?? true);
    equirect.mapping = THREE.EquirectangularReflectionMapping;
    equirect.type = THREE.HalfFloatType;
    if (keepEquirect) {
      equirect.source = createHalfFloatSource(unclipped, unclipped.data);
    }
    const split = splitSun(unclipped, { inPlace: true, stripSun: sunOption });
    const sunGoes: "key" | "sky" =
      sunOption === "auto" ? (split.sun.hard ? "key" : "sky") : sunOption;
    const bounced = applyGroundBounce(
      split.sky,
      split.sky,
      unclipped.width,
      unclipped.height,
      options.groundBounce,
      true,
    );
    const { average, luminance } = summarizeUpperSky(
      bounced ?? split.sky,
      unclipped.width,
      unclipped.height,
    );
    const canReuseEquirect = keepEquirect && sunGoes === "sky" && !bounced;
    lightSource = canReuseEquirect ? equirect : equirect.clone();
    if (lightSource !== equirect) {
      lightSource.source = createHalfFloatSource(unclipped, bounced ?? split.sky);
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    try {
      envTarget = pmrem.fromEquirectangular(lightSource);
    } finally {
      pmrem.dispose();
    }

    if (options.keepLightEquirect) {
      const maxW = options.lightEquirectMaxWidth;
      if (typeof maxW === "number" && Number.isFinite(maxW) && maxW > 0 && unclipped.width > maxW) {
        const scaled = downsampleFloatEquirect(
          bounced ?? split.sky,
          unclipped.width,
          unclipped.height,
          maxW,
        );
        const downTex = new THREE.DataTexture(
          halfFloats(scaled.data),
          scaled.width,
          scaled.height,
          THREE.RGBAFormat,
          THREE.HalfFloatType,
        );
        downTex.mapping = THREE.EquirectangularReflectionMapping;
        downTex.colorSpace = THREE.LinearSRGBColorSpace;
        downTex.needsUpdate = true;
        keptLightEquirect = downTex;
        if (lightSource !== equirect) {
          lightSource.dispose();
          lightSource = null;
        }
      } else {
        keptLightEquirect = lightSource;
      }
    } else if (lightSource !== equirect) {
      lightSource.dispose();
      lightSource = null;
    }
    finalEquirect = equirect;
    if (backdrop === "none") equirect.dispose();
    if (!keepEquirect) {
      finalEquirect = new THREE.DataTexture(null, 0, 0);
      finalEquirect.mapping = THREE.EquirectangularReflectionMapping;
      finalEquirect.type = THREE.HalfFloatType;
      finalEquirect.dispose();
    }
    const rotation = THREE.MathUtils.degToRad(rotationDeg);
    const sun: HdriSun = {
      ...split.sun,
      azimuth: THREE.MathUtils.euclideanModulo(split.sun.azimuth + rotationDeg + 180, 360) - 180,
    };
    dome =
      backdrop === "grounded"
        ? new GroundedSkybox(finalEquirect, cameraHeight, groundRadius)
        : new THREE.Group();
    dome.position.y = backdrop === "grounded" ? cameraHeight - 0.01 : 0;
    dome.rotation.y = rotation;
    dome.renderOrder = BACKDROP_DRAWS_BEFORE_ANY_MODEL;
    dome.name = "Sky";
    return createSkyHandle({
      dome,
      envTarget,
      finalEquirect,
      keptLightEquirect,
      backdrop,
      rotation,
      sun,
      sunGoes,
      average,
      luminance,
      keepEquirect,
    });
  } catch (err) {
    if (dome instanceof GroundedSkybox) {
      dome.geometry.dispose();
      dome.material.dispose();
    }
    envTarget?.dispose();
    const toDispose = new Set<THREE.Texture>([equirect]);
    if (lightSource) toDispose.add(lightSource);
    if (keptLightEquirect) toDispose.add(keptLightEquirect);
    if (finalEquirect) toDispose.add(finalEquirect);
    for (const tex of toDispose) tex.dispose();
    throw err;
  }
}

const KEY_OFF_DEGREES = 10;
const KEY_OFF_RATIO = 1.3;

export function keyOffSun(
  sun: Pick<HdriSun, "azimuth" | "elevation" | "intensity" | "color" | "hard">,
  key: { enabled: boolean; azimuth: number; elevation: number; intensity: number },
  keyId: string,
  sunGoes: "key" | "sky" = "key",
) {
  if (sunGoes === "sky")
    return sun.hard && key.enabled
      ? `loadSky kept the HDRI's hard sun in the sky (sun: "sky"), yet the lights.json key is also on, so both cast sunlight and double shadows: pass { sun: "key" } to loadSky so the key carries the sun, or turn the key off with ${keyEdit(keyId, { enabled: false })}`
      : undefined;
  if (!sun.hard)
    return key.enabled
      ? `this HDRI has no hard sun for the lights.json key to carry, yet the key is on and casts hard shadows the soft sky does not have: give loadSky sun: "sky" and run ${keyEdit(keyId, { enabled: false })} (keep the key only as a lamp of your own)`
      : undefined;
  const turned = Math.abs(
    THREE.MathUtils.euclideanModulo(key.azimuth - sun.azimuth + 180, 360) - 180,
  );
  const aimed =
    turned <= KEY_OFF_DEGREES && Math.abs(key.elevation - sun.elevation) <= KEY_OFF_DEGREES;
  const ratio = Math.max(key.intensity, 1e-6) / Math.max(sun.intensity, 1e-6);
  if (key.enabled && aimed && ratio <= KEY_OFF_RATIO && ratio >= 1 / KEY_OFF_RATIO)
    return undefined;
  const harm = !key.enabled
    ? "the set has lost its sunlight"
    : !aimed
      ? "the shadows fall the wrong way"
      : `the sunlight is too ${ratio < 1 ? "weak" : "strong"} against the sky light`;
  const fix = keyEdit(keyId, {
    enabled: true,
    azimuth: Math.round(sun.azimuth),
    elevation: Math.round(sun.elevation),
    intensity: +sun.intensity.toFixed(2),
    color: sun.color,
  });
  return `lights.json key (${key.enabled ? `azimuth ${key.azimuth.toFixed(0)}, elevation ${key.elevation.toFixed(0)}, intensity ${key.intensity.toFixed(2)}` : "off"}) is off the HDRI's sun (azimuth ${sun.azimuth.toFixed(0)}, elevation ${sun.elevation.toFixed(0)}, intensity ${sun.intensity.toFixed(2)}), so ${harm}: ${fix}`;
}

const BOX_FACE_SPANS = (w: number, h: number, d: number): [number, number][] => [
  [d, h],
  [d, h],
  [w, d],
  [w, d],
  [w, h],
  [w, h],
];

export function metreBox(width: number, height: number, depth: number) {
  const g = new THREE.BoxGeometry(width, height, depth);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  BOX_FACE_SPANS(width, height, depth).forEach(([su, sv], face) => {
    for (let v = 0; v < 4; v++) {
      const i = face * 4 + v;
      uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    }
  });
  return g;
}

export interface WorldUVOptions {
  size?: readonly [number, number, number];
  density?: number;
  seed?: number;
  offset?: readonly [number, number];
  alignLongAxis?: boolean;
}

export function applyWorldUV<T extends THREE.BufferGeometry>(
  geo: T,
  opts: WorldUVOptions = {},
): T {
  const posAttr = geo.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!posAttr || posAttr.count === 0) return geo;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const boxSize = new THREE.Vector3();
  box.getSize(boxSize);

  const sx = opts.size?.[0] ?? (boxSize.x > 1e-6 ? boxSize.x : 1);
  const sy = opts.size?.[1] ?? (boxSize.y > 1e-6 ? boxSize.y : 1);
  const sz = opts.size?.[2] ?? (boxSize.z > 1e-6 ? boxSize.z : 1);
  const density =
    typeof opts.density === "number" && Number.isFinite(opts.density) && opts.density > 0
      ? opts.density
      : 1;
  const alignLongAxis = opts.alignLongAxis ?? true;

  let ou = opts.offset?.[0] ?? 0;
  let ov = opts.offset?.[1] ?? 0;
  if (!opts.offset && opts.seed !== undefined && Number.isFinite(opts.seed)) {
    const rand = mulberry32(opts.seed);
    ou = rand() * 4;
    ov = rand() * 4;
  }

  let uvAttr = geo.getAttribute("uv") as THREE.BufferAttribute | undefined;
  if (!uvAttr || uvAttr.count !== posAttr.count) {
    uvAttr = new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2);
    geo.setAttribute("uv", uvAttr);
  }

  const normalAttr = geo.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const boxDims: readonly [number, number][] = [
    [sz, sy],
    [sz, sy],
    [sx, sz],
    [sx, sz],
    [sx, sy],
    [sx, sy],
  ];

  const isStandardBox =
    posAttr.count === 24 && (geo instanceof THREE.BoxGeometry || geo.type === "BoxGeometry");

  if (isStandardBox) {
    const safeSx = boxSize.x > 1e-6 ? boxSize.x : 1;
    const safeSy = boxSize.y > 1e-6 ? boxSize.y : 1;
    const safeSz = boxSize.z > 1e-6 ? boxSize.z : 1;
    for (let f = 0; f < 6; f++) {
      const [du, dv] = boxDims[f]!;
      const swap = alignLongAxis && dv > du;
      const su = (swap ? dv : du) * density;
      const sv = (swap ? du : dv) * density;
      for (let i = 0; i < 4; i++) {
        const k = f * 4 + i;
        const px = posAttr.getX(k);
        const py = posAttr.getY(k);
        const pz = posAttr.getZ(k);
        let u01: number;
        let v01: number;
        if (f === 0) {
          u01 = (box.max.z - pz) / safeSz;
          v01 = (py - box.min.y) / safeSy;
        } else if (f === 1) {
          u01 = (pz - box.min.z) / safeSz;
          v01 = (py - box.min.y) / safeSy;
        } else if (f === 2) {
          u01 = (px - box.min.x) / safeSx;
          v01 = (pz - box.min.z) / safeSz;
        } else if (f === 3) {
          u01 = (px - box.min.x) / safeSx;
          v01 = (box.max.z - pz) / safeSz;
        } else if (f === 4) {
          u01 = (px - box.min.x) / safeSx;
          v01 = (py - box.min.y) / safeSy;
        } else {
          u01 = (box.max.x - px) / safeSx;
          v01 = (py - box.min.y) / safeSy;
        }
        const rawU = swap ? v01 : u01;
        const rawV = swap ? u01 : v01;
        uvAttr.setXY(k, rawU * su + ou, rawV * sv + ov);
      }
    }
    uvAttr.needsUpdate = true;
    return geo;
  }

  const faceSpans: readonly [number, number][] = [
    [sz, sy],
    [sx, sz],
    [sx, sy],
  ];
  const minCoords = [box.min.x, box.min.y, box.min.z] as const;
  const spans = [
    boxSize.x > 1e-6 ? boxSize.x : 1,
    boxSize.y > 1e-6 ? boxSize.y : 1,
    boxSize.z > 1e-6 ? boxSize.z : 1,
  ] as const;

  for (let i = 0; i < posAttr.count; i++) {
    const nx = normalAttr ? Math.abs(normalAttr.getX(i)) : 0;
    const ny = normalAttr ? Math.abs(normalAttr.getY(i)) : 0;
    const nz = normalAttr ? Math.abs(normalAttr.getZ(i)) : 1;
    const through = nx >= ny && nx >= nz ? 0 : ny >= nx && ny >= nz ? 1 : 2;
    const [a, b] = through === 0 ? [2, 1] : through === 1 ? [0, 2] : [0, 1];
    const [du, dv] = faceSpans[through]!;
    const swap = alignLongAxis && dv > du;
    const ca = (posAttr.getComponent(i, a) - minCoords[a]!) / spans[a]!;
    const cb = (posAttr.getComponent(i, b) - minCoords[b]!) / spans[b]!;
    const su = (swap ? dv : du) * density;
    const sv = (swap ? du : dv) * density;
    const rawU = swap ? cb : ca;
    const rawV = swap ? ca : cb;
    uvAttr.setXY(i, rawU * su + ou, rawV * sv + ov);
  }
  uvAttr.needsUpdate = true;
  return geo;
}

export function metreUv(g: THREE.BufferGeometry, axes: "xy" | "xz" | "zy" | "box" = "xy") {
  if (axes === "box" && !g.getAttribute("normal")) g.computeVertexNormals();
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const n = g.getAttribute("normal") as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    let face = axes;
    if (axes === "box") {
      const x = Math.abs(n.getX(i)), y = Math.abs(n.getY(i)), z = Math.abs(n.getZ(i));
      face = y > x && y > z ? "xz" : x > z ? "zy" : "xy";
    }
    uv[i * 2] = face === "zy" ? p.getZ(i) : p.getX(i);
    uv[i * 2 + 1] = face === "xz" ? p.getZ(i) : p.getY(i);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

export interface SurfaceOptions {
  repeat?: [number, number];
  color?: THREE.ColorRepresentation;
  normalScale?: number;
  displacementScale?: number;
  emissiveIntensity?: number;
  variant?: number;
  breakTiling?: boolean;
  side?: THREE.Side;
  maxTextureSize?: number;
  roughnessFloor?: number;
}

const HEX_TILING = `
bool hexReady = false;
vec3 hexW;
vec2 hexO1, hexO2, hexO3;
uvec2 hexPcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}
vec2 hexHash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return vec2(hexPcg2d(q) >> 8u) * (1.0 / 16777216.0);
}
vec3 hexInitOffsets(vec2 uv) {
  vec2 st = uv * 3.4641016;
  vec2 skewed = vec2(st.x - 0.57735027 * st.y, 1.15470054 * st.y);
  vec2 base = floor(skewed);
  vec3 f = vec3(fract(skewed), 0.0);
  f.z = 1.0 - f.x - f.y;
  float s = step(0.0, -f.z);
  float s2 = 2.0 * s - 1.0;
  vec3 w = max(vec3(-f.z * s2, s - f.y * s2, s - f.x * s2), 0.0);
  hexO1 = hexHash(base + vec2(s));
  hexO2 = hexHash(base + vec2(s, 1.0 - s));
  hexO3 = hexHash(base + vec2(1.0 - s, s));
  return w;
}
vec4 hexMap(sampler2D t, vec2 uv) {
  vec3 w = hexInitOffsets(uv);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec4 c1 = textureGrad(t, uv + hexO1, dx, dy);
  vec4 c2 = textureGrad(t, uv + hexO2, dx, dy);
  vec4 c3 = textureGrad(t, uv + hexO3, dx, dy);
  vec3 luma = vec3(0.299, 0.587, 0.114);
  vec3 W = mix(vec3(1.0), vec3(dot(c1.rgb, luma), dot(c2.rgb, luma), dot(c3.rgb, luma)), 0.6) * pow(w, vec3(7.0));
  hexW = W / max(W.x + W.y + W.z, 1e-6);
  hexReady = true;
  return hexW.x * c1 + hexW.y * c2 + hexW.z * c3;
}
vec4 hexTex(sampler2D t, vec2 uv) {
  if (!hexReady) {
    vec3 w = pow(hexInitOffsets(uv), vec3(7.0));
    hexW = w / max(w.x + w.y + w.z, 1e-6);
    hexReady = true;
  }
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  return hexW.x * textureGrad(t, uv + hexO1, dx, dy) + hexW.y * textureGrad(t, uv + hexO2, dx, dy)
    + hexW.z * textureGrad(t, uv + hexO3, dx, dy);
}
`;
const HEX_CHUNKS = [
  ["map_fragment", "map"],
  ["alphamap_fragment", "alphaMap"],
  ["roughnessmap_fragment", "roughnessMap"],
  ["metalnessmap_fragment", "metalnessMap"],
  ["normal_fragment_maps", "normalMap"],
  ["emissivemap_fragment", "emissiveMap"],
  ["aomap_fragment", "aoMap"],
] as const;

function hexTiling(shader: THREE.WebGLProgramParametersWithUniforms, material: THREE.Material) {
  shader.fragmentShader = HEX_CHUNKS.reduce(
    (source, [chunk, slot]) => {
      const include = `#include <${chunk}>`;
      if (!source.includes(include) && (material as Partial<THREE.MeshStandardMaterial>)[slot])
        console.warn(
          `hex tiling: ${slot} of "${material.name}" is not tiled, a shader hook replaced ${include}. Keep the include and add the code after it`,
        );
      return source.replace(
        include,
        `${THREE.ShaderChunk[chunk].replace(
          /texture2D\( (\w+), (v\w+Uv) \)/g,
          (_, sampler, uv) => `${sampler === "map" ? "hexMap" : "hexTex"}( ${sampler}, ${uv} )`,
        )}\n/*fs-after:${chunk}*/`,
      );
    },
    shader.fragmentShader.replace("#include <common>", `#include <common>\n${HEX_TILING}`),
  );
}

export function applyHexTiling<T extends THREE.Material>(material: T): T {
  if (hasMaterialHook(material, "hex-tiling")) return material;
  if (material.customProgramCacheKey().includes(":stochastic-tiling")) return material;
  addMaterialHook(material, {
    id: "hex-tiling",
    key: "hex-tiling",
    priority: Number.MAX_SAFE_INTEGER,
    onBeforeCompile(shader, _renderer, _uniforms, compiling) {
      hexTiling(shader, compiling);
    },
  });
  return material;
}

interface ImageCacheSlot {
  promise: Promise<THREE.Texture>;
  texture?: THREE.Texture;
  cached: boolean;
  waiters: number;
  liveClones: number;
  closed: boolean;
}

const textureLoader = new THREE.TextureLoader();
const images = new Map<string, ImageCacheSlot>();
const resolvedImages = new Set<THREE.Texture>();
let textureCacheGen = 0;

function maybeDisposeEvictedImageSlot(slot: ImageCacheSlot): void {
  if (slot.cached || slot.closed || slot.waiters > 0 || slot.liveClones > 0 || !slot.texture) {
    return;
  }
  slot.closed = true;
  const tex = slot.texture;
  const img = (tex.source?.data ?? tex.image) as { close?: () => void } | null | undefined;
  tex.dispose();
  if (tex.userData?.isImageBitmap && img && typeof img.close === "function") {
    img.close();
  }
}

export function releaseTextureCache(): void {
  textureCacheGen++;
  const deferredTextures = new Set<THREE.Texture>();
  for (const slot of images.values()) {
    slot.cached = false;
    if (slot.texture && slot.waiters > 0) {
      deferredTextures.add(slot.texture);
    } else if (slot.texture && resolvedImages.has(slot.texture)) {
      slot.closed = true;
    }
  }
  images.clear();
  const textures = Array.from(resolvedImages);
  resolvedImages.clear();
  for (const tex of textures) {
    if (deferredTextures.has(tex)) continue;
    const img = (tex.source?.data ?? tex.image) as { close?: () => void } | null | undefined;
    tex.dispose();
    if (tex.userData?.isImageBitmap && img && typeof img.close === "function") {
      img.close();
    }
  }
}

export function clearAssetCaches(): void {
  releaseModelCache();
  releaseTextureCache();
}

function isKtx2Url(url: string): boolean {
  return /\.ktx2(?:$|[?#])/i.test(url);
}

function resolveSurfaceKtx2Loader(): KTX2Loader | null {
  if (surfaceKtx2Loader) return surfaceKtx2Loader;
  const globalLoader = (globalThis as { __gohansKtx2Loader?: KTX2Loader | null })
    .__gohansKtx2Loader;
  return globalLoader ?? null;
}

export interface LoadBitmapOptions {
  colorSpaceConversion?: "none" | "default";
  imageOrientation?: "from-image" | "flipY";
}

async function fetchImageBitmapOnce(
  url: string,
  opts: LoadBitmapOptions = {},
): Promise<ImageBitmap> {
  if (typeof fetch !== "function" || typeof createImageBitmap !== "function") {
    throw new Error("loadImageBitmap requires fetch and createImageBitmap");
  }
  const colorSpaceConversion = opts.colorSpaceConversion ?? "none";
  const bitmapOpts: ImageBitmapOptions = { colorSpaceConversion };
  if (opts.imageOrientation !== undefined) {
    bitmapOpts.imageOrientation = opts.imageOrientation;
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw Object.assign(
      new Error(`fetch for "${res.url || url}" responded with ${res.status}: ${res.statusText}`),
      { response: res, status: res.status },
    );
  }
  const blob = await res.blob();
  return createImageBitmap(blob, bitmapOpts);
}

export async function loadImageBitmap(
  url: string,
  opts: LoadBitmapOptions = {},
): Promise<ImageBitmap> {
  return retryLoad(() => fetchImageBitmapOnce(url, opts));
}

function loadRawImageTexture(
  url: string,
  colorSpaceConversion: "none" | "default" = "default",
  wantFlipY = true,
): ImageCacheSlot {
  const canUseBitmap =
    colorSpaceConversion === "none" &&
    !isKtx2Url(url) &&
    typeof fetch === "function" &&
    typeof createImageBitmap === "function";
  const cacheKey = canUseBitmap ? `nocs:${wantFlipY ? "fy1" : "fy0"}:${url}` : url;
  let slot = images.get(cacheKey);
  if (!slot) {
    const gen = textureCacheGen;
    const createdSlot: ImageCacheSlot = {
      promise: null as unknown as Promise<THREE.Texture>,
      cached: false,
      waiters: 0,
      liveClones: 0,
      closed: false,
    };
    const loadOnce = async (): Promise<THREE.Texture> => {
      if (isKtx2Url(url)) {
        const ktx2 = resolveSurfaceKtx2Loader();
        if (!ktx2) {
          return Promise.reject(
            new Error(
              `Cannot load KTX2 texture "${url}": KTX2Loader is not configured. Call setupLookdev() or setSurfaceTextureLoader(loader) first.`,
            ),
          );
        }
        return ktx2.loadAsync(url);
      }
      if (canUseBitmap) {
        const bitmap = await fetchImageBitmapOnce(url, {
          colorSpaceConversion: "none",
          imageOrientation: wantFlipY ? "flipY" : "from-image",
        });
        const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
        tex.flipY = false;
        tex.colorSpace = THREE.NoColorSpace;
        tex.userData = { ...tex.userData, isImageBitmap: true };
        tex.needsUpdate = true;
        return tex;
      }
      return textureLoader.loadAsync(url);
    };
    createdSlot.promise = retryLoad<THREE.Texture>(loadOnce, { retryDomError: true })
      .then((tex) => {
        createdSlot.texture = tex;
        if (gen === textureCacheGen && images.get(cacheKey) === createdSlot) {
          createdSlot.cached = true;
          resolvedImages.add(tex);
        } else if (createdSlot.waiters === 0) {
          maybeDisposeEvictedImageSlot(createdSlot);
        }
        return tex;
      })
      .catch((e) => {
        if (images.get(cacheKey) === createdSlot) images.delete(cacheKey);
        throw e;
      });
    images.set(cacheKey, createdSlot);
    slot = createdSlot;
  }
  return slot;
}

export interface LoadTextureOptions {
  srgb?: boolean;
  colorSpaceConversion?: "none" | "default";
  repeat?: readonly [number, number];
  wrap?: THREE.Wrapping;
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
  anisotropy?: number;
  maxTextureSize?: number;
  flipY?: boolean;
}

export async function loadTexture(
  url: string,
  opts: LoadTextureOptions = {},
): Promise<THREE.Texture> {
  const conversion: "none" | "default" =
    opts.colorSpaceConversion ?? (opts.srgb === false ? "none" : "default");
  const wantFlipY = opts.flipY ?? true;
  const slot = loadRawImageTexture(url, conversion, wantFlipY);
  slot.waiters++;
  try {
    const base = await slot.promise;
    const prevSourceVersion = base.source.version;
    const t = base.clone();
    let replacedSource = false;
    if (opts.maxTextureSize && opts.maxTextureSize > 0) {
      const nextSource = downscaleSource(t, opts.maxTextureSize);
      if (nextSource) {
        t.source = nextSource;
        replacedSource = true;
      }
    }
    const wrap = opts.wrap ?? THREE.RepeatWrapping;
    t.wrapS = opts.wrapS ?? wrap;
    t.wrapT = opts.wrapT ?? wrap;
    t.anisotropy = opts.anisotropy ?? ANISOTROPY;
    t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    if (opts.repeat) t.repeat.set(opts.repeat[0], opts.repeat[1]);
    if (
      opts.flipY !== undefined &&
      !(t instanceof THREE.CompressedTexture) &&
      !t.userData?.isImageBitmap
    ) {
      t.flipY = opts.flipY;
    }
    if (!replacedSource && prevSourceVersion > 0) {
      base.source.version = prevSourceVersion;
    } else if (t.source.version === 0) {
      t.needsUpdate = true;
    }
    if (!slot.cached && !replacedSource) {
      slot.liveClones++;
      let released = false;
      const ownDispose = Object.prototype.hasOwnProperty.call(t, "dispose") ? t.dispose : null;
      t.dispose = function (this: THREE.Texture) {
        if (ownDispose) ownDispose.call(this);
        else THREE.Texture.prototype.dispose.call(this);
        if (released) return;
        released = true;
        slot.liveClones--;
        maybeDisposeEvictedImageSlot(slot);
      };
    }
    return t;
  } finally {
    slot.waiters--;
    maybeDisposeEvictedImageSlot(slot);
  }
}

async function texture(
  url: string,
  srgb: boolean,
  repeat: [number, number],
  wrap: THREE.Wrapping = THREE.RepeatWrapping,
  maxTextureSize?: number,
) {
  return loadTexture(url, { srgb, repeat, wrap, maxTextureSize });
}

const DATA_MAPS = ["normalMap", "aoMap", "roughnessMap", "metalnessMap", "alphaMap"] as const;

export async function loadSurface(folder: string, options: SurfaceOptions = {}) {
  if (options.breakTiling && options.displacementScale)
    throw new Error(
      `loadSurface("${folder}"): breakTiling cannot be combined with displacementScale (${options.displacementScale}) because displacement is not hex-tiled and vertices would misalign with hex-tiled maps`,
    );
  const base = folder.endsWith("/") ? folder : `${folder}/`;
  const surfaceUrl = `${base}surface.json`;
  const r = await retryLoad(async () => {
    const res = await fetch(surfaceUrl);
    if (res.status >= 500 && res.status <= 599) {
      throw Object.assign(
        new Error(
          `fetch for "${res.url || surfaceUrl}" responded with ${res.status}: ${res.statusText}`,
        ),
        { response: res },
      );
    }
    return res;
  });
  if (!r.ok)
    throw new Error(
      `${base}surface.json is missing: bun run real-asset get <texture id> writes it with the maps and tile size`,
    );
  const s = await r.json();
  const repeat: [number, number] =
    options.repeat ?? (!s.decal && s.tile ? [1 / s.tile[0], 1 / s.tile[1]] : [1, 1]);
  const wrap =
    s.decal && repeat[0] === 1 && repeat[1] === 1
      ? THREE.ClampToEdgeWrapping
      : THREE.RepeatWrapping;
  const colorFile = options.variant !== undefined ? s.colors?.[options.variant - 1] : s.map;
  if (!colorFile)
    throw new Error(
      `${base} has ${s.colors ? `colour variants 1 to ${s.colors.length} (${s.colors.join(", ")})` : "no colour variants"}`,
    );
  const maxDim = options.maxTextureSize;
  const displace = Boolean(options.displacementScale && s.displacementMap);
  const settled = await Promise.allSettled([
    texture(base + colorFile, true, repeat, wrap, maxDim),
    s.emissiveMap
      ? texture(base + s.emissiveMap, true, repeat, wrap, maxDim)
      : Promise.resolve(undefined),
    ...DATA_MAPS.map((k) =>
      s[k] ? texture(base + s[k], false, repeat, wrap, maxDim) : Promise.resolve(undefined),
    ),
    displace
      ? texture(base + s.displacementMap, false, repeat, wrap, maxDim)
      : Promise.resolve(undefined),
  ]);
  const firstRejection = settled.find(
    (entry): entry is PromiseRejectedResult => entry.status === "rejected",
  );
  if (firstRejection) {
    for (const entry of settled) {
      if (entry.status === "fulfilled" && entry.value) {
        entry.value.dispose();
      }
    }
    throw firstRejection.reason;
  }
  const resolved = settled.map(
    (entry) => (entry as PromiseFulfilledResult<THREE.Texture | undefined>).value,
  );
  const map = resolved[0]!;
  const emissiveMap = resolved[1];
  const data = resolved.slice(2, 2 + DATA_MAPS.length);
  const displacementMap = resolved[2 + DATA_MAPS.length];
  const maps = Object.fromEntries(DATA_MAPS.flatMap((k, i) => (data[i] ? [[k, data[i]]] : [])));
  const material = new THREE.MeshStandardMaterial({
    name: base.split("/").filter(Boolean).pop(),
    map,
    ...maps,
    ...(emissiveMap
      ? {
          emissiveMap,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: options.emissiveIntensity ?? 1,
        }
      : {}),
    ...(displacementMap
      ? {
          displacementMap,
          displacementScale: options.displacementScale,
        }
      : {}),
    normalScale: new THREE.Vector2(options.normalScale ?? 1, options.normalScale ?? 1),
    roughness: 1,
    metalness: s.metalnessMap ? 1 : 0,
    color: options.color ?? 0xffffff,
    alphaTest: s.alphaMap && !s.decal ? 0.5 : 0,
    ...(options.side !== undefined ? { side: options.side } : {}),
    ...(s.decal
      ? { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }
      : {}),
  });
  if (options.breakTiling) applyHexTiling(material);
  if (
    typeof options.roughnessFloor === "number" &&
    Number.isFinite(options.roughnessFloor) &&
    options.roughnessFloor > 0
  ) {
    applyRoughnessFloor(material, options.roughnessFloor);
  }
  return material;
}

export function fixFalseMetals<T extends THREE.Object3D>(root: T, minRoughness = 0.8): T {
  const safeMin = Math.min(1, Math.max(0, Number.isFinite(minRoughness) ? minRoughness : 0.8));
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) {
      if (m instanceof THREE.MeshStandardMaterial && m.metalness === 1 && !m.metalnessMap) {
        m.metalness = 0;
        m.roughness = Math.max(m.roughness, safeMin);
      }
    }
  });
  return root;
}

function readTextureImagePixels(
  image: unknown,
  width: number,
  height: number,
): Uint8ClampedArray | null {
  const dataObj = image as { data?: ArrayLike<number> } | null | undefined;
  if (dataObj?.data && (dataObj.data instanceof Uint8Array || dataObj.data instanceof Uint8ClampedArray)) {
    const src = dataObj.data;
    const imgW = (image as { width?: number }).width ?? width;
    const imgH = (image as { height?: number }).height ?? height;
    if (imgW === width && imgH === height && src.length >= width * height * 4) {
      return new Uint8ClampedArray(src.subarray(0, width * height * 4));
    }
    if (imgW > 0 && imgH > 0 && src.length >= imgW * imgH * 4) {
      const out = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        const sy = Math.min(imgH - 1, Math.floor(((y + 0.5) * imgH) / height));
        for (let x = 0; x < width; x++) {
          const sx = Math.min(imgW - 1, Math.floor(((x + 0.5) * imgW) / width));
          const si = (sy * imgW + sx) * 4;
          const di = (y * width + x) * 4;
          out[di] = src[si]!;
          out[di + 1] = src[si + 1]!;
          out[di + 2] = src[si + 2]!;
          out[di + 3] = src[si + 3]!;
        }
      }
      return out;
    }
  }
  const canvas = createCanvas(width, height) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || typeof ctx.drawImage !== "function") return null;
  if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

export function normalizeAlbedo<T extends THREE.MeshStandardMaterial>(
  material: T,
  target: THREE.ColorRepresentation = "#ffffff",
): T {
  const image = material.map?.source.data ?? material.map?.image;
  if (!image) {
    throw new Error(`normalizeAlbedo: ${material.name || "material"} has no colour map to average`);
  }
  const px = readTextureImagePixels(image, 32, 32);
  if (!px) {
    throw new Error(`normalizeAlbedo: unable to read pixels from ${material.name || "material"}`);
  }
  const sum = new THREE.Color(0, 0, 0);
  const texel = new THREE.Color();
  for (let i = 0; i < px.length; i += 4) {
    sum.add(
      texel.setRGB(
        (px[i] ?? 0) / 255,
        (px[i + 1] ?? 0) / 255,
        (px[i + 2] ?? 0) / 255,
        THREE.SRGBColorSpace,
      ),
    );
  }
  sum.multiplyScalar(4 / Math.max(4, px.length));
  material.color.set(target);
  material.color.setRGB(
    material.color.r / Math.max(sum.r, 0.02),
    material.color.g / Math.max(sum.g, 0.02),
    material.color.b / Math.max(sum.b, 0.02),
  );
  return material;
}

export interface RepaintAlbedoOptions {
  contrast?: number;
  name?: string;
  size?: number;
}

export function repaintAlbedo<T extends THREE.MeshStandardMaterial>(
  source: T,
  color: THREE.ColorRepresentation,
  opts: RepaintAlbedoOptions = {},
): T {
  const map = source.map;
  if (!map) {
    throw new Error(`repaintAlbedo: ${source.name || "material"} has no colour map`);
  }
  const image = (map.source.data ?? map.image) as { width?: number; height?: number } | undefined;
  const imgW = image?.width ?? 64;
  const imgH = image?.height ?? 64;
  const size = opts.size ? Math.max(4, Math.round(opts.size)) : 0;
  const width = size || imgW;
  const height = size || imgH;
  const contrast = Number.isFinite(opts.contrast) ? Math.max(0, opts.contrast!) : 1;

  const px = readTextureImagePixels(image, width, height);
  if (!px) {
    throw new Error(`repaintAlbedo: unable to read pixels from ${source.name || "material"}`);
  }
  const lum = (i: number) => 0.3 * px[i]! + 0.59 * px[i + 1]! + 0.11 * px[i + 2]!;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += lum(i);
  const mean = Math.max(1e-3, sum / Math.max(1, px.length / 4));
  const hex = new THREE.Color(color).getHex(THREE.SRGBColorSpace);
  const paint = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  for (let i = 0; i < px.length; i += 4) {
    const k = 1 + (lum(i) / mean - 1) * contrast;
    px[i] = Math.min(255, Math.max(0, Math.round(paint[0]! * k)));
    px[i + 1] = Math.min(255, Math.max(0, Math.round(paint[1]! * k)));
    px[i + 2] = Math.min(255, Math.max(0, Math.round(paint[2]! * k)));
  }

  const canvas = createCanvas(width, height) as unknown as HTMLCanvasElement;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let painted: THREE.Texture;
  if (ctx && "width" in canvas) {
    const imgData = ctx.createImageData(width, height);
    imgData.data.set(px);
    ctx.putImageData(imgData, 0, 0);
    painted = map.clone();
    const nextTexUserData = { ...painted.userData };
    delete nextTexUserData.shared;
    delete nextTexUserData.cached;
    painted.userData = nextTexUserData;
    painted.source = new THREE.TextureSource(canvas);
  } else {
    painted = new THREE.DataTexture(new Uint8Array(px), width, height, THREE.RGBAFormat);
  }
  painted.colorSpace = THREE.SRGBColorSpace;
  painted.wrapS = painted.wrapT = THREE.RepeatWrapping;
  painted.repeat.copy(map.repeat);
  painted.anisotropy = map.anisotropy;
  painted.needsUpdate = true;

  const material = source.clone() as T;
  const nextMatUserData = { ...material.userData };
  delete nextMatUserData.shared;
  delete nextMatUserData.cached;
  material.userData = nextMatUserData;
  material.map = painted;
  material.color.set("#ffffff");
  if (opts.name) material.name = opts.name;
  return material;
}

export function applySheetTexture<T extends THREE.Object3D>(group: T): T {
  group.updateMatrixWorld(true);
  const home = group.matrixWorld.clone().invert();
  const local = new THREE.Matrix4();
  const at = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const prevGeos = new Set<THREE.BufferGeometry>();
  const newGeos = new Set<THREE.BufferGeometry>();
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    local.multiplyMatrices(home, o.matrixWorld);
    const prevGeo = o.geometry;
    const g = (prevGeo.index ? prevGeo.toNonIndexed() : prevGeo.clone()) as THREE.BufferGeometry;
    const nextUserData = { ...g.userData };
    delete nextUserData.shared;
    delete nextUserData.cached;
    g.userData = nextUserData;
    const p = g.getAttribute("position");
    if (!p) {
      g.dispose();
      return;
    }
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i + 2 < p.count; i += 3) {
      at[0].fromBufferAttribute(p, i).applyMatrix4(local);
      at[1].fromBufferAttribute(p, i + 1).applyMatrix4(local);
      at[2].fromBufferAttribute(p, i + 2).applyMatrix4(local);
      const face = ab.subVectors(at[1], at[0]).cross(ac.subVectors(at[2], at[0])).toArray().map(Math.abs);
      const through = face.indexOf(Math.max(...face));
      const [a, b] = through === 0 ? [2, 1] : through === 1 ? [0, 2] : [0, 1];
      at.forEach((v, k) => uv.set([v.getComponent(a!), v.getComponent(b!)], (i + k) * 2));
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    o.geometry = g;
    newGeos.add(g);
    if (!prevGeo.userData?.shared && !prevGeo.userData?.cached) {
      prevGeos.add(prevGeo);
    }
  });
  for (const oldGeo of prevGeos) {
    if (!newGeos.has(oldGeo)) oldGeo.dispose();
  }
  return group;
}

export function metreTexture<T extends THREE.Texture>(
  tex: T,
  repeat: readonly [number, number] = [1, 1],
  srgb = true,
): T {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = ANISOTROPY;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.needsUpdate = true;
  return tex;
}
