import * as THREE from "three";

import {
  collectPersonTextures,
  disposeDroppedPersonTextures,
  disposeGeometryPreservingShared,
  disposeSupersededMaterials,
  getLazyMorphRecord,
  isSharedCacheTexture,
  isSharedGeometry,
  isSharedMaterial,
  isolateSharedMaterials,
  makeShallowGeometry,
  markSharedGeometry,
  peekLazyMorphGeometry,
  registerDerivedGeometry,
  registerLazyMorphOverlay,
  releaseIsolatedMaterials,
  resolveLazyMorphGeometry,
  stripSharedUserData,
} from "./person";

export const SKIN_MASK_LAYER = 12;

export interface SkinGaussianTerm {
  readonly variance: number;
  readonly weight: readonly [number, number, number];
}

export const SKIN_DIFFUSION_PROFILE: readonly SkinGaussianTerm[] = [
  { variance: 0.0064, weight: [0.233, 0.455, 0.649] },
  { variance: 0.0484, weight: [0.1, 0.336, 0.344] },
  { variance: 0.187, weight: [0.118, 0.198, 0.0] },
  { variance: 0.567, weight: [0.113, 0.007, 0.007] },
  { variance: 1.99, weight: [0.358, 0.004, 0.0] },
  { variance: 7.41, weight: [0.078, 0.0, 0.0] },
] as const;

export type MaterialShaderCompileHook = (
  shader: THREE.WebGLProgramParametersWithUniforms,
  renderer: THREE.WebGLRenderer,
) => void;

interface HookEntry {
  cacheKey: string;
  compile: MaterialShaderCompileHook;
}

interface MaterialHookChain {
  origCompile: THREE.Material["onBeforeCompile"];
  origCacheKey: THREE.Material["customProgramCacheKey"];
  origClone: THREE.Material["clone"];
  installedCompile: THREE.Material["onBeforeCompile"];
  installedCacheKey: THREE.Material["customProgramCacheKey"];
  installedClone: THREE.Material["clone"];
  hasCustomCacheKey: boolean;
  hasCustomCompile: boolean;
  hasCustomClone: boolean;
  hooks: Map<string, HookEntry[]>;
}

const HOOK_CHAINS = new WeakMap<THREE.Material, MaterialHookChain>();

function restoreChainIfEmpty(material: THREE.Material, current: MaterialHookChain): void {
  if (current.hooks.size !== 0) return;
  if (
    material.onBeforeCompile === current.installedCompile &&
    material.customProgramCacheKey === current.installedCacheKey
  ) {
    material.onBeforeCompile = current.origCompile;
    material.customProgramCacheKey = current.origCacheKey;
    if (material.clone === current.installedClone) {
      if (current.hasCustomClone) material.clone = current.origClone;
      else delete (material as { clone?: unknown }).clone;
    }
    HOOK_CHAINS.delete(material);
  }
}

export function stripMaterialShaderHook(
  material: THREE.Material,
  id: string,
): boolean {
  const current = HOOK_CHAINS.get(material);
  if (!current || !current.hooks.has(id)) return false;
  current.hooks.delete(id);
  restoreChainIfEmpty(material, current);
  material.needsUpdate = true;
  return true;
}

export function attachMaterialShaderHook(
  material: THREE.Material,
  id: string,
  cacheKey: string,
  compile: MaterialShaderCompileHook,
): () => void {
  let chain = HOOK_CHAINS.get(material);
  if (!chain) {
    const hasCustomCacheKey =
      material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
    const hasCustomCompile =
      material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
    const hasCustomClone =
      material.clone !== THREE.Material.prototype.clone;
    const activeChain: MaterialHookChain = {
      origCompile: material.onBeforeCompile,
      origCacheKey: material.customProgramCacheKey,
      origClone: material.clone,
      installedCompile: material.onBeforeCompile,
      installedCacheKey: material.customProgramCacheKey,
      installedClone: material.clone,
      hasCustomCacheKey,
      hasCustomCompile,
      hasCustomClone,
      hooks: new Map(),
    };
    const installedCacheKey: THREE.Material["customProgramCacheKey"] = function customProgramCacheKey(
      this: THREE.Material,
    ) {
      const base = activeChain.hasCustomCacheKey
        ? activeChain.origCacheKey.call(this)
        : activeChain.hasCustomCompile
          ? activeChain.origCompile.toString()
          : "";
      const keys = [...activeChain.hooks.values()]
        .filter((stack) => stack.length > 0)
        .map((stack) => stack[stack.length - 1]!.cacheKey);
      if (keys.length === 0) return base;
      return base ? `${base}|${keys.join("|")}` : keys.join("|");
    };
    const installedCompile: THREE.Material["onBeforeCompile"] = function onBeforeCompile(
      this: THREE.Material,
      shader,
      renderer,
    ) {
      if (activeChain.origCompile) activeChain.origCompile.call(this, shader, renderer);
      for (const stack of activeChain.hooks.values()) {
        const top = stack[stack.length - 1];
        if (top) top.compile(shader, renderer);
      }
    };
    const installedClone: THREE.Material["clone"] = function clone(this: THREE.Material) {
      const cloned = activeChain.origClone.call(this);
      if (cloned.onBeforeCompile === activeChain.installedCompile) {
        cloned.onBeforeCompile = activeChain.origCompile;
      }
      if (cloned.customProgramCacheKey === activeChain.installedCacheKey) {
        cloned.customProgramCacheKey = activeChain.origCacheKey;
      }
      if (cloned.clone === activeChain.installedClone) {
        if (activeChain.hasCustomClone) cloned.clone = activeChain.origClone;
        else delete (cloned as { clone?: unknown }).clone;
      }
      for (const [hookId, stack] of activeChain.hooks.entries()) {
        for (const entry of stack) {
          attachMaterialShaderHook(cloned, hookId, entry.cacheKey, entry.compile);
        }
      }
      return cloned;
    };
    activeChain.installedCacheKey = installedCacheKey;
    activeChain.installedCompile = installedCompile;
    activeChain.installedClone = installedClone;
    chain = activeChain;
    HOOK_CHAINS.set(material, chain);
    material.customProgramCacheKey = installedCacheKey;
    material.onBeforeCompile = installedCompile;
    material.clone = installedClone;
  }
  const entry: HookEntry = { cacheKey, compile };
  let stack = chain.hooks.get(id);
  if (!stack) {
    stack = [];
    chain.hooks.set(id, stack);
  }
  stack.push(entry);
  material.needsUpdate = true;

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = HOOK_CHAINS.get(material);
    if (!current) return;
    const currentStack = current.hooks.get(id);
    if (currentStack) {
      const idx = currentStack.lastIndexOf(entry);
      if (idx !== -1) currentStack.splice(idx, 1);
      if (currentStack.length === 0) current.hooks.delete(id);
    }
    restoreChainIfEmpty(material, current);
    material.needsUpdate = true;
  };
}

const lutCache = new Map<string, THREE.DataTexture>();

function evaluateSkinDiffusion(distanceMm: number, out: [number, number, number]): void {
  const d2 = distanceMm * distanceMm;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < SKIN_DIFFUSION_PROFILE.length; i++) {
    const term = SKIN_DIFFUSION_PROFILE[i]!;
    const invStd = 1 / Math.sqrt(2 * Math.PI * term.variance);
    const gauss = Math.exp(-d2 / (2 * term.variance)) * invStd;
    r += term.weight[0] * gauss;
    g += term.weight[1] * gauss;
    b += term.weight[2] * gauss;
  }
  out[0] = r;
  out[1] = g;
  out[2] = b;
}

export function bakePreIntegratedSkinLUT(width = 256, height = 64): THREE.DataTexture {
  const w = Math.max(8, Math.round(width));
  const h = Math.max(4, Math.round(height));
  const cacheKey = `${w}x${h}`;
  const existing = lutCache.get(cacheKey);
  if (existing) return existing;

  const data = new Uint8Array(w * h * 4);
  const steps = 96;
  const stepAngle = (2 * Math.PI) / steps;
  const sampleRgb: [number, number, number] = [0, 0, 0];
  const ring = new Float64Array(steps * 3);

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const invRadius = Math.max(v, 1e-4);
    const radiusMm = 1 / invRadius;
    let denR = 0;
    let denG = 0;
    let denB = 0;
    for (let s = 0; s < steps; s++) {
      const delta = -Math.PI + (s + 0.5) * stepAngle;
      evaluateSkinDiffusion(2 * radiusMm * Math.sin(Math.abs(delta) * 0.5), sampleRgb);
      ring.set(sampleRgb, s * 3);
      denR += sampleRgb[0];
      denG += sampleRgb[1];
      denB += sampleRgb[2];
    }

    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const ndl = u * 2 - 1;
      const theta = Math.acos(Math.min(1, Math.max(-1, ndl)));

      let numR = 0;
      let numG = 0;
      let numB = 0;

      for (let s = 0; s < steps; s++) {
        const delta = -Math.PI + (s + 0.5) * stepAngle;
        const diffuse = Math.max(0, Math.cos(theta + delta));
        numR += diffuse * ring[s * 3]!;
        numG += diffuse * ring[s * 3 + 1]!;
        numB += diffuse * ring[s * 3 + 2]!;
      }

      const fallback = Math.max(0, ndl);
      const r = denR > 1e-9 ? numR / denR : fallback;
      const g = denG > 1e-9 ? numG / denG : fallback;
      const b = denB > 1e-9 ? numB / denB : fallback;

      const idx = (y * w + x) * 4;
      data[idx] = Math.round(Math.min(1, Math.max(0, r)) * 255);
      data[idx + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255);
      data[idx + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  persistentTextures.add(texture);
  lutCache.set(cacheKey, texture);
  return texture;
}

export const skinTranslucencyPatch = `
vec3 raSkinBackTranslucency(
  const in vec3 lightDir,
  const in vec3 lightColor,
  const in vec3 viewDir,
  const in vec3 normalDir,
  const in vec3 diffuseAlbedo,
  const in float curvature,
  const in float strength
) {
  vec3 backVec = normalize( lightDir + normalDir * 0.35 );
  float scatter = pow( max( dot( viewDir, -backVec ), 0.0 ), 3.0 );
  float thinness = smoothstep( 0.12, 0.85, curvature );
  vec3 bloodTint = vec3( 0.94, 0.22, 0.11 );
  return lightColor * bloodTint * scatter * thinness * strength * diffuseAlbedo * RECIPROCAL_PI;
}
`;

export interface Canvas2DContextLike {
  drawImage: (image: CanvasImageSource, dx: number, dy: number, dw?: number, dh?: number) => void;
  createImageData?: (w: number, h: number) => { data: Uint8ClampedArray };
  getImageData: (sx: number, sy: number, sw: number, sh: number) => { data: Uint8ClampedArray };
  putImageData: (imageData: { data: Uint8ClampedArray }, dx: number, dy: number) => void;
}

export interface AtlasCanvasLike {
  width: number;
  height: number;
  getContext: (
    contextId: "2d",
    settings?: { willReadFrequently?: boolean },
  ) => Canvas2DContextLike | null;
}

export type CreateCanvasFn = (width: number, height: number) => AtlasCanvasLike | null;

export function createDefaultCanvas(width: number, height: number): AtlasCanvasLike | null {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as AtlasCanvasLike;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height) as unknown as AtlasCanvasLike;
  }
  return null;
}

const ownedCanvasTextures = new WeakSet<THREE.Texture>();
const ownedCanvasOwners = new WeakMap<THREE.Texture, WeakRef<THREE.Object3D>>();
const MANUAL_SHARED_SOURCE_OWNER: object = {};
const sharedTextureSourceOwners = new WeakMap<THREE.Texture["source"], Set<object>>();
const liveTextureSourceConsumers = new WeakMap<THREE.Texture["source"], Set<object>>();
const persistentTextures = new WeakSet<THREE.Texture>();

export function markPersistentTexture(texture: THREE.Texture): void {
  persistentTextures.add(texture);
}

export function isPersistentTexture(texture: THREE.Texture | null | undefined): boolean {
  return Boolean(
    texture &&
      (persistentTextures.has(texture) ||
        texture.userData?.shared ||
        texture.userData?.cached),
  );
}

export function markSharedTextureSource(
  source: THREE.Texture["source"],
  owner: object = MANUAL_SHARED_SOURCE_OWNER,
): void {
  let owners = sharedTextureSourceOwners.get(source);
  if (!owners) {
    owners = new Set();
    sharedTextureSourceOwners.set(source, owners);
  }
  owners.add(owner);
}

export function unmarkSharedTextureSource(
  source: THREE.Texture["source"],
  owner?: object,
): void {
  if (owner === undefined) {
    sharedTextureSourceOwners.delete(source);
    return;
  }
  const owners = sharedTextureSourceOwners.get(source);
  if (!owners) return;
  owners.delete(owner);
  if (owners.size === 0) sharedTextureSourceOwners.delete(source);
}

export function isSharedTextureSource(
  source: THREE.Texture["source"],
  excludeOwner?: object,
): boolean {
  const owners = sharedTextureSourceOwners.get(source);
  if (!owners || owners.size === 0) return false;
  if (excludeOwner === undefined) return true;
  return owners.size > (owners.has(excludeOwner) ? 1 : 0);
}

export function isManuallySharedTextureSource(source: THREE.Texture["source"]): boolean {
  return Boolean(sharedTextureSourceOwners.get(source)?.has(MANUAL_SHARED_SOURCE_OWNER));
}

export function retainTextureSourceConsumer(
  source: THREE.Texture["source"],
  owner: object,
): void {
  let consumers = liveTextureSourceConsumers.get(source);
  if (!consumers) {
    consumers = new Set();
    liveTextureSourceConsumers.set(source, consumers);
  }
  consumers.add(owner);
}

export function releaseTextureSourceConsumer(
  source: THREE.Texture["source"],
  owner: object,
): void {
  const consumers = liveTextureSourceConsumers.get(source);
  if (!consumers) return;
  consumers.delete(owner);
  if (consumers.size === 0) liveTextureSourceConsumers.delete(source);
}

export function isTextureSourceRetained(
  source: THREE.Texture["source"],
  excludeOwner?: object,
): boolean {
  if (isSharedTextureSource(source, excludeOwner)) return true;
  const consumers = liveTextureSourceConsumers.get(source);
  if (!consumers || consumers.size === 0) return false;
  if (excludeOwner === undefined) return true;
  return consumers.size > (consumers.has(excludeOwner) ? 1 : 0);
}

const closedBitmaps = new WeakSet<object>();

export function closeUnsharedBitmap(
  source: THREE.Texture["source"] | null | undefined,
  excludeOwner?: object,
): void {
  if (!source || isTextureSourceRetained(source, excludeOwner)) return;
  const data = source.data as { close?: unknown } | null | undefined;
  if (!data || typeof data.close !== "function" || closedBitmaps.has(data)) return;
  if (typeof ImageBitmap === "function" && !(data instanceof ImageBitmap)) return;
  closedBitmaps.add(data);
  (data as { close: () => void }).close();
}

export function isOwnedCanvasTexture(texture: THREE.Texture | null | undefined): boolean {
  return Boolean(texture && ownedCanvasTextures.has(texture));
}

export function markOwnedCanvasTexture(
  texture: THREE.Texture,
  ownerRoot?: THREE.Object3D,
): void {
  ownedCanvasTextures.add(texture);
  if (ownerRoot) ownedCanvasOwners.set(texture, new WeakRef(ownerRoot));
}

function isSameOrRelatedRoot(a: THREE.Object3D, b: THREE.Object3D): boolean {
  if (a === b) return true;
  for (let cur = a.parent; cur; cur = cur.parent) {
    if (cur === b) return true;
  }
  for (let cur = b.parent; cur; cur = cur.parent) {
    if (cur === a) return true;
  }
  return false;
}

export function isOwnedCanvasTextureOf(
  texture: THREE.Texture | null | undefined,
  root: THREE.Object3D,
): boolean {
  if (!texture || !ownedCanvasTextures.has(texture)) return false;
  const owner = ownedCanvasOwners.get(texture)?.deref();
  return !owner || isSameOrRelatedRoot(owner, root);
}

export function disposeSupersededOwnedTexture(
  texture: THREE.Texture | null | undefined,
  activeRoot?: THREE.Object3D,
): boolean {
  if (!texture || !ownedCanvasTextures.has(texture)) return false;
  if (isSharedCacheTexture(texture)) return false;
  if (activeRoot) {
    const owner = ownedCanvasOwners.get(texture)?.deref();
    if (owner && !isSameOrRelatedRoot(owner, activeRoot)) return false;
  }
  ownedCanvasTextures.delete(texture);
  ownedCanvasOwners.delete(texture);
  texture.dispose();
  return true;
}

export function disposeSupersededOwnedTextures(
  root: THREE.Object3D,
  superseded: Iterable<THREE.Texture>,
): number {
  const candidates = new Set<THREE.Texture>();
  for (const tex of superseded) {
    if (isOwnedCanvasTexture(tex)) candidates.add(tex);
  }
  if (candidates.size === 0) return 0;

  const stillReferenced = new Set<THREE.Texture>();
  const scan = (obj: THREE.Object3D) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) {
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture && candidates.has(val)) stillReferenced.add(val);
      }
    }
  };
  if (root instanceof THREE.Mesh && root.children.length === 0) scan(root);
  else root.traverse(scan);

  let disposed = 0;
  for (const tex of candidates) {
    if (!stillReferenced.has(tex) && disposeSupersededOwnedTexture(tex, root)) {
      disposed++;
    }
  }
  return disposed;
}

export function getCanvasDrawableImage(
  texture: THREE.Texture | null | undefined,
): (CanvasImageSource & { width: number; height: number }) | null {
  if (
    !texture ||
    texture instanceof THREE.CompressedTexture ||
    texture instanceof THREE.DataTexture ||
    Boolean((texture as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture)
  ) {
    return null;
  }
  const image = texture.image as (CanvasImageSource & { width?: number; height?: number }) | null | undefined;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (!image || width <= 0 || height <= 0) return null;
  return image as CanvasImageSource & { width: number; height: number };
}

export function cloneTextureWithCanvas(
  sourceTexture: THREE.Texture,
  canvas: AtlasCanvasLike,
  ownerRoot?: THREE.Object3D,
): THREE.Texture {
  const next = sourceTexture.clone();
  stripSharedUserData(next);
  next.source = new THREE.TextureSource(canvas as unknown as HTMLCanvasElement);
  next.needsUpdate = true;
  markOwnedCanvasTexture(next, ownerRoot);
  return next;
}

export type SkinCurvatureMode = "auto" | "vertex" | "screen";

export interface RealisticSkinOptions {
  curvatureScale?: number;
  curvatureMode?: SkinCurvatureMode;
  smoothPasses?: number;
  sssStrength?: number;
  poreStrength?: number;
  poreScale?: number;
  wetness?: number;
  flush?: number;
  melanin?: number;
  translucency?: number;
  sebumStrength?: number;
  enableMaskLayer?: boolean;
  lutWidth?: number;
  lutHeight?: number;
}

export interface RealisticSkinHandle {
  readonly materials: THREE.MeshStandardMaterial[];
  readonly lut: THREE.DataTexture;
  readonly curvatureMode: SkinCurvatureMode;
  wetness: number;
  flush: number;
  melanin: number;
  poreStrength: number;
  sssStrength: number;
  translucency: number;
  setWetness(value: number): void;
  setFlush(value: number): void;
  setMelanin(value: number): void;
  setPoreStrength(value: number): void;
  setSssStrength(value: number): void;
  setTranslucency(value: number): void;
  setCurvatureMode(mode: "vertex" | "screen"): void;
  dispose(): void;
}

interface SkinUniformBlock {
  uSkinLut: { value: THREE.DataTexture };
  uSkinCurvatureScale: { value: number };
  uSkinUseVertexCurvature: { value: number };
  uSkinSssStrength: { value: number };
  uSkinPoreStrength: { value: number };
  uSkinPoreScale: { value: number };
  uSkinWetness: { value: number };
  uSkinFlush: { value: number };
  uSkinMelanin: { value: number };
  uSkinTranslucency: { value: number };
  uSkinSebumStrength: { value: number };
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function isSkinMesh(mesh: THREE.Mesh, material: THREE.Material): boolean {
  const kind = mesh.userData?.MhObjectType;
  if (kind === "Basemesh") return true;
  if (
    kind === "Hair" ||
    kind === "Eyebrows" ||
    kind === "Eyelashes" ||
    kind === "Eyes" ||
    kind === "Teeth" ||
    kind === "Tongue" ||
    kind === "Clothes"
  ) {
    return false;
  }
  if (/hair|brow|lash|eye|cornea|iris|teeth|tooth|tongue/i.test(material.name)) return false;
  const isBodyAtlas =
    kind === undefined &&
    /(?:^|[_-])body(?:$|[_-])/i.test(material.name) &&
    !/skin|head|face/i.test(material.name);
  if (isBodyAtlas) return false;
  return /skin|head|face/i.test(material.name);
}

function collectSkinTargets(
  target: THREE.Material | THREE.Object3D,
  enableMaskLayer: boolean,
  opts?: { inPlace?: boolean },
) {
  const directTarget =
    target instanceof THREE.Material || (target instanceof THREE.Mesh && target.children.length === 0);
  const isolated = isolateSharedMaterials(
    target,
    (mesh, mat): mat is THREE.MeshStandardMaterial =>
      mat instanceof THREE.MeshStandardMaterial &&
      (directTarget || (mesh !== null && isSkinMesh(mesh, mat))),
    opts,
  );
  if (enableMaskLayer) {
    for (const mesh of isolated.meshes) mesh.layers.enable(SKIN_MASK_LAYER);
  }
  return isolated;
}

const curvatureSmoothPasses = new WeakMap<
  THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  number
>();
const curvedGeometryCache = new WeakMap<
  THREE.BufferGeometry,
  Map<number, THREE.BufferGeometry>
>();

export function copySkinCurvatureMeta(
  srcAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
  dstAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
): void {
  if (!srcAttr || !dstAttr) return;
  const passes = curvatureSmoothPasses.get(srcAttr);
  if (passes !== undefined) curvatureSmoothPasses.set(dstAttr, passes);
}

export function bakeSkinCurvature(
  mesh: THREE.Mesh,
  opts: { smoothPasses?: number } = {},
): boolean {
  const geo = mesh.geometry;
  const pos = geo.getAttribute("position");
  const norm = geo.getAttribute("normal");
  if (!pos || !norm || pos.count === 0) return false;

  mesh.updateMatrixWorld(true);
  if (mesh instanceof THREE.SkinnedMesh && mesh.skeleton) {
    mesh.skeleton.update();
  }
  const hasValidSkin =
    mesh instanceof THREE.SkinnedMesh &&
    Boolean(mesh.skeleton) &&
    Boolean(geo.getAttribute("skinIndex")) &&
    Boolean(geo.getAttribute("skinWeight"));

  const count = pos.count;
  const worldPos: THREE.Vector3[] = [];
  const worldNorm: THREE.Vector3[] = [];
  const normalMat = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const weldMap = new Map<string, number>();
  const vertGroup = new Int32Array(count);
  let groupCount = 0;

  for (let i = 0; i < count; i++) {
    if (hasValidSkin) {
      (mesh as THREE.SkinnedMesh).getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    } else {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    }
    n.fromBufferAttribute(norm, i).applyMatrix3(normalMat);
    if (n.lengthSq() > 1e-12) n.normalize();
    else n.set(0, 1, 0);
    worldPos.push(v.clone());
    worldNorm.push(n.clone());
    const key = `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
    let gid = weldMap.get(key);
    if (gid === undefined) {
      gid = groupCount++;
      weldMap.set(key, gid);
    }
    vertGroup[i] = gid;
  }

  const curvSum = new Float64Array(groupCount);
  const weightSum = new Float64Array(groupCount);
  const neighbors = Array.from({ length: groupCount }, () => new Set<number>());
  const index = geo.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(count / 3);

  const addEdge = (a: number, b: number) => {
    const len = worldPos[a]!.distanceTo(worldPos[b]!);
    if (len < 1e-6) return;
    const dn = worldNorm[a]!.distanceTo(worldNorm[b]!);
    const k = dn / len;
    const ga = vertGroup[a]!;
    const gb = vertGroup[b]!;
    curvSum[ga]! += k * len;
    weightSum[ga]! += len;
    curvSum[gb]! += k * len;
    weightSum[gb]! += len;
    if (ga !== gb) {
      neighbors[ga]!.add(gb);
      neighbors[gb]!.add(ga);
    }
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    addEdge(i0, i1);
    addEdge(i1, i2);
    addEdge(i2, i0);
  }

  let cur = new Float32Array(groupCount);
  for (let g = 0; g < groupCount; g++) {
    cur[g] = weightSum[g]! > 1e-9 ? curvSum[g]! / weightSum[g]! : 0;
  }

  const passes = Math.max(0, Math.round(opts.smoothPasses ?? 2));
  for (let pass = 0; pass < passes; pass++) {
    const next = new Float32Array(groupCount);
    for (let g = 0; g < groupCount; g++) {
      const nbrs = neighbors[g]!;
      if (nbrs.size === 0) {
        next[g] = cur[g]!;
        continue;
      }
      let sum = cur[g]! * 2;
      let cnt = 2;
      for (const nb of nbrs) {
        sum += cur[nb]!;
        cnt++;
      }
      next[g] = sum / cnt;
    }
    cur = next;
  }

  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = cur[vertGroup[i]!]!;
  }
  const attr = new THREE.BufferAttribute(out, 1);
  geo.setAttribute("aSkinCurvature", attr);
  curvatureSmoothPasses.set(attr, passes);
  return true;
}

const SKIN_VERTEX_PARS = `
#include <common>
attribute float aSkinCurvature;
varying vec3 vSkinWorldPos;
varying vec2 vSkinUv;
varying float vSkinCurvature;
`;

const SKIN_VERTEX_PROJECT = `
#include <project_vertex>
vec4 raSkinWp = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  raSkinWp = batchingMatrix * raSkinWp;
#endif
#ifdef USE_INSTANCING
  raSkinWp = instanceMatrix * raSkinWp;
#endif
raSkinWp = modelMatrix * raSkinWp;
vSkinWorldPos = raSkinWp.xyz;
vSkinUv = uv;
vSkinCurvature = aSkinCurvature;
`;

const SKIN_FRAGMENT_PARS = `
#include <common>
uniform sampler2D uSkinLut;
uniform float uSkinCurvatureScale;
uniform float uSkinUseVertexCurvature;
uniform float uSkinSssStrength;
uniform float uSkinPoreStrength;
uniform float uSkinPoreScale;
uniform float uSkinWetness;
uniform float uSkinFlush;
uniform float uSkinMelanin;
uniform float uSkinTranslucency;
uniform float uSkinSebumStrength;
varying vec3 vSkinWorldPos;
varying vec2 vSkinUv;
varying float vSkinCurvature;

float raSkinCurvature = 0.0;
float raSkinCavity = 1.0;

uint raSkinPcg( uint v ) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u;
  return ( word >> 22u ) ^ word;
}

float raSkinHash21( ivec2 p ) {
  uint h = raSkinPcg( uint( p.x ) ^ raSkinPcg( uint( p.y ) * 1664525u + 1013904223u ) );
  return float( h ) * ( 1.0 / 4294967296.0 );
}

float raSkinValueNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  ivec2 ip = ivec2( i );
  float a = raSkinHash21( ip );
  float b = raSkinHash21( ip + ivec2( 1, 0 ) );
  float c = raSkinHash21( ip + ivec2( 0, 1 ) );
  float d = raSkinHash21( ip + ivec2( 1, 1 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

vec2 raSkinPoreField( vec2 uv, float scale ) {
  vec2 p = uv * scale;
  vec2 cell = floor( p );
  vec2 frac = fract( p );
  float minDist = 1.0;
  for ( int oy = -1; oy <= 1; oy++ ) {
    for ( int ox = -1; ox <= 1; ox++ ) {
      ivec2 g = ivec2( cell ) + ivec2( ox, oy );
      vec2 jitter = vec2( raSkinHash21( g ), raSkinHash21( g + ivec2( 37, 91 ) ) );
      vec2 diff = vec2( float( ox ), float( oy ) ) + jitter - frac;
      minDist = min( minDist, dot( diff, diff ) );
    }
  }
  float porePit = smoothstep( 0.04, 0.28, minDist );
  float microGrain = raSkinValueNoise( p * 2.3 );
  float height = mix( 0.55, 1.0, porePit ) * 0.7 + microGrain * 0.3;
  float cavity = mix( 0.62, 1.0, porePit );
  return vec2( height, cavity );
}

vec3 raSkinPerturbNormal( vec3 surfPos, vec3 surfNorm, float heightVal, float strength, float faceDir ) {
  vec3 dPosX = dFdx( surfPos );
  vec3 dPosY = dFdy( surfPos );
  float dHx = dFdx( heightVal );
  float dHy = dFdy( heightVal );
  vec3 r1 = cross( dPosY, surfNorm );
  vec3 r2 = cross( surfNorm, dPosX );
  float det = dot( dPosX, r1 ) * faceDir;
  float absDet = abs( det );
  if ( absDet < 1e-9 ) return surfNorm;
  vec3 surfGrad = sign( det ) * ( dHx * r1 + dHy * r2 ) * strength;
  float maxGrad = absDet * 0.45;
  float gradLen = length( surfGrad );
  if ( gradLen > maxGrad ) surfGrad *= maxGrad / gradLen;
  return normalize( absDet * surfNorm - surfGrad );
}
${skinTranslucencyPatch}
`;

const SKIN_LIGHTS_PARS_PATCH = `
#include <lights_physical_pars_fragment>
#undef RE_Direct
void RE_Direct_Skin(
  const in IncidentLight directLight,
  const in vec3 geometryPosition,
  const in vec3 geometryNormal,
  const in vec3 geometryViewDir,
  const in vec3 geometryClearcoatNormal,
  const in PhysicalMaterial material,
  inout ReflectedLight reflectedLight
) {
  vec3 prevDiffuse = reflectedLight.directDiffuse;
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float rawNdotL = dot( geometryNormal, directLight.direction );
  vec3 lutRgb = texture2D( uSkinLut, vec2( rawNdotL * 0.5 + 0.5, raSkinCurvature ) ).rgb;
  vec3 hSum = directLight.direction + geometryViewDir;
  float hLen = length( hSum );
  vec3 halfDir = hLen > 1e-5 ? hSum / hLen : geometryNormal;
  float dotVH = saturate( dot( geometryViewDir, halfDir ) );
  vec3 F = F_Schlick( material.specularColor, material.specularF90, dotVH );
  vec3 sssDiffuse = directLight.color * lutRgb * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F );
  reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, prevDiffuse + sssDiffuse, uSkinSssStrength );
  float dotNL = saturate( rawNdotL );
  float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
  float dotNH = saturate( dot( geometryNormal, halfDir ) );
  float sebumRough = mix( 0.26, 0.09, uSkinWetness );
  float sebumAlpha = sebumRough * sebumRough;
  float sebumD = D_GGX( sebumAlpha, dotNH );
  float sebumV = V_GGX_SmithCorrelated( sebumAlpha, dotNL, dotNV );
  vec3 sebumF = F_Schlick( vec3( 0.028 ), 1.0, dotVH );
  float cavitySpec = mix( raSkinCavity * raSkinCavity, 1.0, uSkinWetness * 0.65 );
  reflectedLight.directSpecular += directLight.color * dotNL * sebumF * ( sebumV * sebumD ) * ( uSkinSebumStrength + uSkinWetness * 0.55 ) * cavitySpec;
  reflectedLight.directDiffuse += raSkinBackTranslucency(
    directLight.direction,
    directLight.color,
    geometryViewDir,
    geometryNormal,
    material.diffuseContribution,
    raSkinCurvature,
    uSkinTranslucency
  );
}
#define RE_Direct RE_Direct_Skin
`;

const SKIN_COLOR_PATCH = `
#include <color_fragment>
if ( abs( uSkinMelanin ) > 1e-4 ) {
  vec3 melaninScale = mix( vec3( 1.0 ), vec3( 0.58, 0.44, 0.34 ), saturate( uSkinMelanin ) );
  vec3 fairScale = mix( vec3( 1.0 ), vec3( 1.18, 1.14, 1.12 ), saturate( -uSkinMelanin ) );
  diffuseColor.rgb *= uSkinMelanin >= 0.0 ? melaninScale : fairScale;
}
if ( uSkinFlush > 1e-4 ) {
  vec3 flushTint = vec3( 1.0, 0.68, 0.62 );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * flushTint, saturate( uSkinFlush ) * 0.65 );
}
`;

const SKIN_ROUGHNESS_PATCH = `
#include <roughnessmap_fragment>
roughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.16 ), saturate( uSkinWetness ) * 0.85 );
`;

const SKIN_NORMAL_PATCH = `
#include <normal_fragment_maps>
{
  if ( uSkinUseVertexCurvature > 0.5 ) {
    raSkinCurvature = clamp( vSkinCurvature * uSkinCurvatureScale, 0.0, 1.0 );
  } else {
    #ifndef FLAT_SHADED
      vec3 raMacroN = normalize( vNormal );
    #else
      vec3 raMacroN = normal;
    #endif
    float raNDelta = length( fwidth( raMacroN ) );
    float raPDelta = max( length( fwidth( vSkinWorldPos ) ), 1e-4 );
    raSkinCurvature = clamp( ( raNDelta / raPDelta ) * uSkinCurvatureScale, 0.0, 1.0 );
  }
  raSkinCavity = 1.0;
  if ( uSkinPoreStrength > 1e-4 ) {
    vec2 raPoreUv = vSkinUv * uSkinPoreScale;
    float raPoreAa = 1.0 - smoothstep( 0.25, 0.75, length( fwidth( raPoreUv ) ) );
    if ( raPoreAa > 1e-3 ) {
      vec2 raPore = raSkinPoreField( vSkinUv, uSkinPoreScale );
      raSkinCavity = mix( 1.0, raPore.y, saturate( uSkinPoreStrength ) * raPoreAa );
      float raPixelScale = max( length( fwidth( -vViewPosition ) ), 1e-4 );
      normal = raSkinPerturbNormal( -vViewPosition, normal, raPore.x, uSkinPoreStrength * raPixelScale * 0.35 * raPoreAa, faceDirection );
    }
  }
}
`;

const SKIN_PHYSICAL_PATCH = `
#include <lights_physical_fragment>
{
  float raSpecOcc = mix( raSkinCavity * raSkinCavity, 1.0, saturate( uSkinWetness ) * 0.65 );
  material.specularColor *= raSpecOcc;
  material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, material.metalness );
  #ifdef USE_CLEARCOAT
    material.clearcoat = saturate( max( material.clearcoat, uSkinWetness * 0.72 + uSkinSebumStrength * 0.18 ) );
    material.clearcoatRoughness = min( material.clearcoatRoughness, mix( 0.32, 0.08, saturate( uSkinWetness ) ) );
  #endif
}
`;

export function applyRealisticSkin(
  materialOrRoot: THREE.Material | THREE.Object3D,
  opts: RealisticSkinOptions = {},
): RealisticSkinHandle {
  const lut = bakePreIntegratedSkinLUT(opts.lutWidth ?? 256, opts.lutHeight ?? 64);
  const { materials, meshes, bindings, clonedMap, owner } = collectSkinTargets(
    materialOrRoot,
    opts.enableMaskLayer ?? true,
  );
  const requestedPasses = Math.max(0, Math.round(opts.smoothPasses ?? 2));
  const swappedSharedGeos: {
    mesh: THREE.Mesh;
    origGeo: THREE.BufferGeometry;
    curvedGeo: THREE.BufferGeometry;
  }[] = [];
  const bakeMeshCurvature = (mesh: THREE.Mesh): boolean => {
    const origGeo = mesh.geometry;
    const existingCurv = origGeo.getAttribute("aSkinCurvature");
    if (existingCurv && (curvatureSmoothPasses.get(existingCurv) ?? 2) === requestedPasses) {
      return true;
    }
    if (isSharedGeometry(origGeo)) {
      let byPasses = curvedGeometryCache.get(origGeo);
      const cachedGeo = byPasses?.get(requestedPasses);
      if (cachedGeo) {
        mesh.geometry = cachedGeo;
        swappedSharedGeos.push({ mesh, origGeo, curvedGeo: cachedGeo });
        return true;
      }
      const lazy = getLazyMorphRecord(origGeo);
      const curvedGeo = makeShallowGeometry(origGeo, !lazy);
      mesh.geometry = curvedGeo;
      if (!bakeSkinCurvature(mesh, { smoothPasses: requestedPasses })) {
        mesh.geometry = origGeo;
        disposeGeometryPreservingShared(curvedGeo);
        return false;
      }
      markSharedGeometry(curvedGeo);
      registerDerivedGeometry(origGeo, curvedGeo);
      if (lazy) {
        registerLazyMorphOverlay(curvedGeo, origGeo, lazy.dictionary, { shared: true });
      }
      if (!byPasses) {
        byPasses = new Map();
        curvedGeometryCache.set(origGeo, byPasses);
      }
      byPasses.set(requestedPasses, curvedGeo);
      swappedSharedGeos.push({ mesh, origGeo, curvedGeo });
      return true;
    }
    return bakeSkinCurvature(mesh, { smoothPasses: requestedPasses });
  };
  let mode: SkinCurvatureMode = opts.curvatureMode ?? "auto";
  let bakedAny = false;
  if (mode !== "screen") {
    for (const mesh of meshes) {
      if (bakeMeshCurvature(mesh)) bakedAny = true;
    }
  }
  const useVertex = mode === "vertex" || (mode === "auto" && bakedAny);

  const uniforms: SkinUniformBlock = {
    uSkinLut: { value: lut },
    uSkinCurvatureScale: { value: clamp(opts.curvatureScale ?? 0.025, 0.005, 2) },
    uSkinUseVertexCurvature: { value: useVertex ? 1 : 0 },
    uSkinSssStrength: { value: clamp(opts.sssStrength ?? 0.85, 0, 1) },
    uSkinPoreStrength: { value: clamp(opts.poreStrength ?? 0.35, 0, 1) },
    uSkinPoreScale: { value: clamp(opts.poreScale ?? 95, 8, 512) },
    uSkinWetness: { value: clamp(opts.wetness ?? 0, 0, 1) },
    uSkinFlush: { value: clamp(opts.flush ?? 0, 0, 1) },
    uSkinMelanin: { value: clamp(opts.melanin ?? 0, -1, 1) },
    uSkinTranslucency: { value: clamp(opts.translucency ?? 0.35, 0, 2) },
    uSkinSebumStrength: { value: clamp(opts.sebumStrength ?? 0.32, 0, 1.5) },
  };

  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    const detach = attachMaterialShaderHook(mat, "real-actor-skin", "ra-skin-v1", (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", SKIN_VERTEX_PARS)
        .replace("#include <project_vertex>", SKIN_VERTEX_PROJECT);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", SKIN_FRAGMENT_PARS)
        .replace("#include <lights_physical_pars_fragment>", SKIN_LIGHTS_PARS_PATCH)
        .replace("#include <color_fragment>", SKIN_COLOR_PATCH)
        .replace("#include <roughnessmap_fragment>", SKIN_ROUGHNESS_PATCH)
        .replace("#include <normal_fragment_maps>", SKIN_NORMAL_PATCH)
        .replace("#include <lights_physical_fragment>", SKIN_PHYSICAL_PATCH);
    });
    detachers.push(detach);
  }

  const handle: RealisticSkinHandle = {
    materials,
    lut,
    get curvatureMode() {
      return mode;
    },
    get wetness() {
      return uniforms.uSkinWetness.value;
    },
    set wetness(v: number) {
      uniforms.uSkinWetness.value = clamp(v, 0, 1);
    },
    get flush() {
      return uniforms.uSkinFlush.value;
    },
    set flush(v: number) {
      uniforms.uSkinFlush.value = clamp(v, 0, 1);
    },
    get melanin() {
      return uniforms.uSkinMelanin.value;
    },
    set melanin(v: number) {
      uniforms.uSkinMelanin.value = clamp(v, -1, 1);
    },
    get poreStrength() {
      return uniforms.uSkinPoreStrength.value;
    },
    set poreStrength(v: number) {
      uniforms.uSkinPoreStrength.value = clamp(v, 0, 1);
    },
    get sssStrength() {
      return uniforms.uSkinSssStrength.value;
    },
    set sssStrength(v: number) {
      uniforms.uSkinSssStrength.value = clamp(v, 0, 1);
    },
    get translucency() {
      return uniforms.uSkinTranslucency.value;
    },
    set translucency(v: number) {
      uniforms.uSkinTranslucency.value = clamp(v, 0, 2);
    },
    setWetness(v: number) {
      uniforms.uSkinWetness.value = clamp(v, 0, 1);
    },
    setFlush(v: number) {
      uniforms.uSkinFlush.value = clamp(v, 0, 1);
    },
    setMelanin(v: number) {
      uniforms.uSkinMelanin.value = clamp(v, -1, 1);
    },
    setPoreStrength(v: number) {
      uniforms.uSkinPoreStrength.value = clamp(v, 0, 1);
    },
    setSssStrength(v: number) {
      uniforms.uSkinSssStrength.value = clamp(v, 0, 1);
    },
    setTranslucency(v: number) {
      uniforms.uSkinTranslucency.value = clamp(v, 0, 2);
    },
    setCurvatureMode(nextMode: "vertex" | "screen") {
      mode = nextMode;
      if (nextMode === "vertex" && !bakedAny) {
        for (const mesh of meshes) {
          if (bakeMeshCurvature(mesh)) bakedAny = true;
        }
      }
      uniforms.uSkinUseVertexCurvature.value = nextMode === "vertex" ? 1 : 0;
    },
    dispose() {
      releaseIsolatedMaterials(
        bindings,
        clonedMap,
        () => {
          for (const detach of detachers) detach();
          detachers.length = 0;
        },
        owner,
      );
      for (const { mesh, origGeo, curvedGeo } of swappedSharedGeos) {
        const hydrated = peekLazyMorphGeometry(curvedGeo);
        if (mesh.geometry === curvedGeo) {
          mesh.geometry = origGeo;
        } else if (hydrated && mesh.geometry === hydrated) {
          mesh.geometry = resolveLazyMorphGeometry(origGeo) ?? origGeo;
        }
      }
      swappedSharedGeos.length = 0;
    },
  };

  return handle;
}

export interface FaceGlossOptions {
  skinRoughness?: number;
  eyeRoughness?: number;
  lipRoughness?: number;
  specularIntensity?: number;
  clearSpecularMaps?: boolean;
  size?: number;
}

export interface FaceGlossHandle {
  readonly map: THREE.DataTexture;
  readonly materials: THREE.MeshStandardMaterial[];
}

const faceGlossCache = new Map<string, THREE.DataTexture>();

export function createFaceGlossMap(opts: FaceGlossOptions = {}): THREE.DataTexture {
  const size = Math.max(32, Math.round(opts.size ?? 256));
  const skinByte = Math.round(clamp(opts.skinRoughness ?? 172 / 255, 0, 1) * 255);
  const eyeByte = Math.round(clamp(opts.eyeRoughness ?? 24 / 255, 0, 1) * 255);
  const lipByte = Math.round(clamp(opts.lipRoughness ?? 100 / 255, 0, 1) * 255);
  const cacheKey = `${size}:${skinByte}:${eyeByte}:${lipByte}`;
  const cached = faceGlossCache.get(cacheKey);
  if (cached) return cached;

  const data = new Uint8Array(size * size * 4);
  const scale = size / 256;
  const eyeX1 = Math.round(92 * scale);
  const eyeY0 = Math.round(154 * scale);
  const lipX0 = Math.round(116 * scale);
  const lipX1 = Math.round(140 * scale);
  const lipY0 = Math.round(99 * scale);
  const lipY1 = Math.round(113 * scale);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let g = skinByte;
      if (x < eyeX1 && y >= eyeY0) {
        g = eyeByte;
      } else if (x >= lipX0 && x < lipX1 && y >= lipY0 && y < lipY1) {
        g = lipByte;
      }
      const idx = (y * size + x) * 4;
      data[idx] = 0;
      data[idx + 1] = g;
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.colorSpace = THREE.LinearSRGBColorSpace;
  map.flipY = false;
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  persistentTextures.add(map);
  faceGlossCache.set(cacheKey, map);
  return map;
}

export function applyFaceGloss(
  target: THREE.Material | THREE.Object3D,
  opts: FaceGlossOptions = {},
): FaceGlossHandle {
  const map = createFaceGlossMap(opts);
  const { materials, bindings, clonedMap } = collectSkinTargets(target, false, { inPlace: true });
  const clearSpec = opts.clearSpecularMaps ?? true;
  const specIntensity = opts.specularIntensity ?? 0.5;
  const replacedTextures = new Set<THREE.Texture>();
  for (const mat of materials) {
    if (mat.roughnessMap && mat.roughnessMap !== map && !isPersistentTexture(mat.roughnessMap)) {
      replacedTextures.add(mat.roughnessMap);
    }
    mat.roughness = 1;
    mat.roughnessMap = map;
    if (mat instanceof THREE.MeshPhysicalMaterial) {
      if (clearSpec) {
        if (mat.specularIntensityMap && !isPersistentTexture(mat.specularIntensityMap)) {
          replacedTextures.add(mat.specularIntensityMap);
        }
        if (mat.specularColorMap && !isPersistentTexture(mat.specularColorMap)) {
          replacedTextures.add(mat.specularColorMap);
        }
        mat.specularIntensityMap = null;
        mat.specularColorMap = null;
        mat.specularColor.set(1, 1, 1);
      }
      mat.specularIntensity = specIntensity;
    }
    mat.needsUpdate = true;
  }
  if (replacedTextures.size > 0) {
    const stillUsed = new Set<THREE.Texture>();
    const scanMat = (m: THREE.Material | null | undefined) => {
      if (!m) return;
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture) stillUsed.add(val);
      }
    };
    if (target instanceof THREE.Material) {
      scanMat(target);
    } else {
      target.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of list) scanMat(m);
        scanMat(obj.customDepthMaterial);
        scanMat(obj.customDistanceMaterial);
      });
    }
    for (const orig of clonedMap.keys()) scanMat(orig);
    for (const b of bindings) scanMat(b.orig);
    disposeDroppedPersonTextures(
      replacedTextures,
      stillUsed,
      target instanceof THREE.Object3D ? target : undefined,
    );
  }
  return { map, materials };
}

export interface DarkenEyeIrisesOptions {
  materialMatch?: RegExp;
  irisCenter?: readonly [number, number];
  irisRadius?: number;
  irisTint?: readonly [number, number, number];
  scleraTint?: readonly [number, number, number];
  darkenBrows?: boolean;
  browColor?: readonly [number, number, number];
  createCanvas?: CreateCanvasFn;
}

export function darkenEyeIrises(
  root: THREE.Object3D,
  opts: DarkenEyeIrisesOptions = {},
): number {
  const materialMatch = opts.materialMatch ?? /_head$/;
  const [cx, cy] = opts.irisCenter ?? [0.2633, 0.932];
  const radius = opts.irisRadius ?? 0.019;
  const irisTint = opts.irisTint ?? [0.3, 0.17, 0.09];
  const scleraTint = opts.scleraTint ?? [0.6, 0.54, 0.48];
  const darkenBrows = opts.darkenBrows ?? true;
  const browColor = opts.browColor ?? [42, 30, 23];
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const clonedMaterials = new Map<THREE.Material, THREE.Material>();
  const supersededMaps = new Set<THREE.Texture>();

  const processMaterial = (material: THREE.Material): THREE.Material => {
    const cached = clonedMaterials.get(material);
    if (cached) return cached;

    const std = material as THREE.MeshStandardMaterial;
    if (!materialMatch.test(std.name) || !std.map) return material;
    const image = getCanvasDrawableImage(std.map);
    if (!image) return material;
    const { width, height } = image;

    const canvas = createCanvas(width, height);
    if (!canvas) return material;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return material;

    try {
      ctx.drawImage(image, 0, 0);
    } catch {
      return material;
    }
    const imageData = ctx.getImageData(0, 0, width, height);
    const pixels = imageData.data;
    const r0 = Math.max(0.001, radius - 0.0015);
    const r1 = radius + 0.0015;

    for (let i = 0; i < pixels.length; i += 4) {
      const texelIdx = i / 4;
      const u = (texelIdx % width) / width;
      const v = Math.floor(texelIdx / width) / height;
      const r = pixels[i]!;
      const g = pixels[i + 1]!;
      const b = pixels[i + 2]!;

      if (u < 0.36 && v > 0.58) {
        if (u >= 0.2 && v >= 0.84) {
          const dist = Math.hypot(u - cx, v - cy);
          const iris = 1 - THREE.MathUtils.smoothstep(dist, r0, r1);
          pixels[i] = Math.round(r * THREE.MathUtils.lerp(scleraTint[0], irisTint[0], iris));
          pixels[i + 1] = Math.round(g * THREE.MathUtils.lerp(scleraTint[1], irisTint[1], iris));
          pixels[i + 2] = Math.round(b * THREE.MathUtils.lerp(scleraTint[2], irisTint[2], iris));
        }
        continue;
      }

      if (darkenBrows) {
        const x = Math.abs(u - 0.5);
        const halfBand = THREE.MathUtils.lerp(0.0075, 0.003, THREE.MathUtils.smoothstep(x, 0.02, 0.11));
        const off = Math.abs(v - 0.2455 - 3 * (x - 0.06) ** 2) / halfBand;
        const k =
          (1 - THREE.MathUtils.smoothstep(off, 0.5, 1.2)) *
          THREE.MathUtils.smoothstep(x, 0.012, 0.02) *
          (1 - THREE.MathUtils.smoothstep(x, 0.1, 0.112)) *
          (0.7 + 0.3 * Math.sin(x * 2300 + v * 900));
        if (k > 1e-4) {
          pixels[i] = Math.round(THREE.MathUtils.lerp(r, browColor[0], k));
          pixels[i + 1] = Math.round(THREE.MathUtils.lerp(g, browColor[1], k));
          pixels[i + 2] = Math.round(THREE.MathUtils.lerp(b, browColor[2], k));
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
    const nextMaterial = std.clone();
    stripSharedUserData(nextMaterial);
    nextMaterial.map = cloneTextureWithCanvas(std.map, canvas, root);
    if (!isSharedMaterial(material) && std.map instanceof THREE.Texture) {
      supersededMaps.add(std.map);
    }
    clonedMaterials.set(material, nextMaterial);
    return nextMaterial;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(processMaterial)
      : processMaterial(obj.material);
  });

  if (supersededMaps.size > 0) {
    disposeDroppedPersonTextures(
      supersededMaps,
      collectPersonTextures(root, clonedMaterials.keys()),
      root,
    );
  }
  disposeSupersededMaterials(root, clonedMaterials.keys());

  return clonedMaterials.size;
}
