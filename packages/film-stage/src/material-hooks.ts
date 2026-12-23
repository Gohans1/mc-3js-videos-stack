import * as THREE from "three";

export type MaterialHookCallback = (
  shader: THREE.WebGLProgramParametersWithUniforms,
  renderer: THREE.WebGLRenderer,
  sharedUniforms: Record<string, THREE.IUniform>,
  material: THREE.Material,
) => void;

export interface MaterialHook {
  id?: string;
  key: string;
  priority?: number;
  uniforms?: Record<string, THREE.IUniform>;
  onBeforeCompile: MaterialHookCallback;
}

export interface MaterialHookHandle {
  readonly id: string;
  readonly key: string;
  readonly uniforms: Record<string, THREE.IUniform>;
  readonly active: boolean;
  detach(): void;
  dispose(): void;
}

interface HookEntry {
  id: string;
  key: string;
  priority: number;
  order: number;
  uniforms: Record<string, THREE.IUniform>;
  ownedUniformKeys: string[];
  onBeforeCompile: MaterialHookCallback;
  handle: MaterialHookHandle;
  detached: boolean;
}

interface HookLayer {
  material: THREE.Material;
  baseCompile: THREE.Material["onBeforeCompile"];
  baseKey: THREE.Material["customProgramCacheKey"];
  baseClone: THREE.Material["clone"];
  hadOwnClone: boolean;
  installedCompile: THREE.Material["onBeforeCompile"];
  installedKey: THREE.Material["customProgramCacheKey"];
  installedClone: THREE.Material["clone"];
  uniforms: Record<string, THREE.IUniform>;
  entries: HookEntry[];
  nextOrder: number;
  prevLayer: HookLayer | null;
  writesPosition?: boolean;
}

const HOOK_LAYERS = new WeakMap<THREE.Material, HookLayer>();
const SHADOW_LIKE_ATTR_CACHE = new WeakMap<THREE.Material, ShadowLikeResult>();
let anonymousHookSeq = 0;

const POSITION_WRITE = /\b(?:transformed|mvPosition|gl_Position)\b(?:\s*\.\w+)?\s*[-+*/]?=(?!=)/g;

export const countPositionWrites = (source: string): number => source.match(POSITION_WRITE)?.length ?? 0;

export function hookedPositionWrite(material: THREE.Material): boolean | "uncompiled" {
  const layer = HOOK_LAYERS.get(material);
  if (!layer) return false;
  return layer.writesPosition ?? "uncompiled";
}

function cloneHookUniformValue(value: unknown): unknown {
  if (
    value instanceof THREE.Vector2 ||
    value instanceof THREE.Vector3 ||
    value instanceof THREE.Vector4 ||
    value instanceof THREE.Color ||
    value instanceof THREE.Matrix3 ||
    value instanceof THREE.Matrix4
  ) {
    return value.clone();
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneHookUniformValue(item));
  }
  return value;
}

function cloneHookUniforms(
  uniforms: Record<string, THREE.IUniform>,
): Record<string, THREE.IUniform> {
  const out: Record<string, THREE.IUniform> = {};
  for (const [k, u] of Object.entries(uniforms)) {
    out[k] = { value: cloneHookUniformValue(u?.value) };
  }
  return out;
}

function collectOrderedLayers(topLayer: HookLayer): HookLayer[] {
  const layers: HookLayer[] = [];
  let cursor: HookLayer | null = topLayer;
  while (cursor) {
    layers.push(cursor);
    cursor = cursor.prevLayer;
  }
  layers.reverse();
  return layers;
}

function formatCacheSegment(key: string): string {
  if (!key) return "";
  return key.startsWith(":") ? key : `:${key}`;
}

function getSortedEntries(entries: readonly HookEntry[]): HookEntry[] {
  return [...entries].sort((a, b) => a.priority - b.priority || a.order - b.order);
}

function findEntryAcrossLayers(layer: HookLayer | undefined, id: string): HookEntry | null {
  let cursor: HookLayer | null | undefined = layer;
  while (cursor) {
    const found = cursor.entries.find((e) => !e.detached && e.id === id);
    if (found) return found;
    cursor = cursor.prevLayer;
  }
  return null;
}

function createLayer(
  material: THREE.Material,
  prevLayer: HookLayer | null,
  sharedUniforms: Record<string, THREE.IUniform>,
): HookLayer {
  const baseCompile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey;
  const hadOwnClone = Object.prototype.hasOwnProperty.call(material, "clone");
  const baseClone = material.clone;

  const layer: HookLayer = {
    material,
    baseCompile,
    baseKey,
    baseClone,
    hadOwnClone,
    installedCompile: baseCompile,
    installedKey: baseKey,
    installedClone: baseClone,
    uniforms: sharedUniforms,
    entries: [],
    nextOrder: 0,
    prevLayer,
  };

  const isDefaultKey = baseKey === THREE.Material.prototype.customProgramCacheKey;

  const dispatchKey = (): string => {
    const base = isDefaultKey ? baseCompile.toString() : baseKey.call(material);
    const ordered = getSortedEntries(layer.entries);
    let out = base;
    for (const entry of ordered) {
      out += formatCacheSegment(entry.key);
    }
    return out;
  };

  const dispatchCompile: THREE.Material["onBeforeCompile"] = (shader, renderer) => {
    const writesBefore = countPositionWrites(shader.vertexShader);
    baseCompile.call(material, shader, renderer);
    for (const [k, u] of Object.entries(layer.uniforms)) {
      if (!(k in shader.uniforms)) {
        shader.uniforms[k] = u;
      }
    }
    const ordered = getSortedEntries(layer.entries);
    for (const entry of ordered) {
      for (const [k, u] of Object.entries(entry.uniforms)) {
        shader.uniforms[k] = layer.uniforms[k] ?? u;
      }
      entry.onBeforeCompile(shader, renderer, layer.uniforms, material);
    }
    layer.writesPosition = countPositionWrites(shader.vertexShader) > writesBefore;
  };

  const wrappedClone: THREE.Material["clone"] = function cloneWithHooks(this: THREE.Material) {
    const topLayer = HOOK_LAYERS.get(this) ?? layer;
    const layers = collectOrderedLayers(topLayer);
    const root = layers[0]!;
    const cloned = root.baseClone.call(this);
    if (cloned.onBeforeCompile === topLayer.installedCompile) {
      cloned.onBeforeCompile = root.baseCompile;
    }
    if (cloned.customProgramCacheKey === topLayer.installedKey) {
      cloned.customProgramCacheKey = root.baseKey;
    }
    if (cloned.clone === topLayer.installedClone) {
      if (root.hadOwnClone) {
        cloned.clone = root.baseClone;
      } else if (Object.prototype.hasOwnProperty.call(cloned, "clone")) {
        delete (cloned as { clone?: unknown }).clone;
      }
    }
    for (const srcLayer of layers) {
      for (const entry of getSortedEntries(srcLayer.entries)) {
        if (entry.detached) continue;
        addMaterialHook(cloned, {
          id: entry.id,
          key: entry.key,
          priority: entry.priority,
          uniforms: cloneHookUniforms(entry.uniforms),
          onBeforeCompile: entry.onBeforeCompile,
        });
      }
    }
    return cloned;
  };

  layer.installedKey = dispatchKey;
  layer.installedCompile = dispatchCompile;
  layer.installedClone = wrappedClone;
  material.customProgramCacheKey = dispatchKey;
  material.onBeforeCompile = dispatchCompile;
  material.clone = wrappedClone;
  HOOK_LAYERS.set(material, layer);
  return layer;
}

function cleanupLayerIfEmpty(layer: HookLayer): void {
  if (layer.entries.length > 0) return;
  const current = HOOK_LAYERS.get(layer.material);
  if (
    current === layer &&
    layer.material.onBeforeCompile === layer.installedCompile &&
    layer.material.customProgramCacheKey === layer.installedKey
  ) {
    layer.material.onBeforeCompile = layer.baseCompile;
    layer.material.customProgramCacheKey = layer.baseKey;
    if (layer.material.clone === layer.installedClone) {
      if (layer.hadOwnClone) {
        layer.material.clone = layer.baseClone;
      } else {
        delete (layer.material as { clone?: unknown }).clone;
      }
    }
    if (layer.prevLayer) {
      HOOK_LAYERS.set(layer.material, layer.prevLayer);
    } else {
      HOOK_LAYERS.delete(layer.material);
    }
  }
}

export function addMaterialHook(
  material: THREE.Material,
  hook: MaterialHook,
): MaterialHookHandle {
  const existingLayer = HOOK_LAYERS.get(material);
  const id = hook.id ?? `hook-${++anonymousHookSeq}`;

  if (hook.id) {
    const existing = findEntryAcrossLayers(existingLayer, hook.id);
    if (existing) return existing.handle;
  }

  let layer: HookLayer;
  if (
    existingLayer &&
    material.onBeforeCompile === existingLayer.installedCompile &&
    material.customProgramCacheKey === existingLayer.installedKey
  ) {
    layer = existingLayer;
  } else {
    const shared = existingLayer ? existingLayer.uniforms : {};
    layer = createLayer(material, existingLayer ?? null, shared);
  }

  const hookUniforms = hook.uniforms ?? {};
  const ownedUniformKeys: string[] = [];
  for (const [k, u] of Object.entries(hookUniforms)) {
    if (!(k in layer.uniforms)) {
      layer.uniforms[k] = u;
      ownedUniformKeys.push(k);
    }
  }

  let entry!: HookEntry;
  const detach = () => {
    if (entry.detached) return;
    entry.detached = true;
    const idx = layer.entries.indexOf(entry);
    if (idx !== -1) layer.entries.splice(idx, 1);
    for (const k of entry.ownedUniformKeys) {
      const stillUsed = layer.entries.some((other) => k in other.uniforms);
      if (!stillUsed) delete layer.uniforms[k];
    }
    cleanupLayerIfEmpty(layer);
    layer.writesPosition = undefined;
    material.needsUpdate = true;
  };

  const handle: MaterialHookHandle = {
    id,
    key: hook.key,
    uniforms: layer.uniforms,
    get active() {
      return !entry.detached;
    },
    detach,
    dispose: detach,
  };

  entry = {
    id,
    key: hook.key,
    priority: hook.priority ?? 0,
    order: layer.nextOrder++,
    uniforms: hookUniforms,
    ownedUniformKeys,
    onBeforeCompile: hook.onBeforeCompile,
    handle,
    detached: false,
  };

  layer.entries.push(entry);
  layer.writesPosition = undefined;
  material.needsUpdate = true;
  return handle;
}

export function getMaterialHookUniforms(
  material: THREE.Material,
): Record<string, THREE.IUniform> {
  return HOOK_LAYERS.get(material)?.uniforms ?? {};
}

export function hasMaterialHook(material: THREE.Material, id: string): boolean {
  return findEntryAcrossLayers(HOOK_LAYERS.get(material), id) !== null;
}

export function removeMaterialHook(material: THREE.Material, id: string): boolean {
  const entry = findEntryAcrossLayers(HOOK_LAYERS.get(material), id);
  if (!entry) return false;
  entry.handle.detach();
  return true;
}

export function listMaterialHookIds(material: THREE.Material): string[] {
  const layers: HookLayer[] = [];
  let cursor = HOOK_LAYERS.get(material) ?? null;
  while (cursor) {
    layers.push(cursor);
    cursor = cursor.prevLayer;
  }
  layers.reverse();
  const ids: string[] = [];
  for (const l of layers) {
    for (const e of getSortedEntries(l.entries)) {
      if (!e.detached) ids.push(e.id);
    }
  }
  return ids;
}

export interface ShadowLikeOptions {
  target?: THREE.Object3D;
  depthPacking?: THREE.DepthPackingStrategies;
  alphaTest?: number;
  side?: THREE.Side;
}

export interface ShadowLikeResult {
  depthMaterial: THREE.MeshDepthMaterial;
  distanceMaterial: THREE.MeshDistanceMaterial;
  attach(target: THREE.Object3D): void;
  sync(): void;
  dispose(): void;
}

interface ShadowSourceMaterialProps {
  map?: THREE.Texture | null;
  alphaMap?: THREE.Texture | null;
  displacementMap?: THREE.Texture | null;
  displacementScale?: number;
  displacementBias?: number;
}

export function shadowLike(
  material: THREE.Material,
  vertexHook: MaterialHook | MaterialHookCallback,
  opts: ShadowLikeOptions = {},
): ShadowLikeResult {
  const src = material as THREE.Material & ShadowSourceMaterialProps;
  const resolvedHook: MaterialHook =
    typeof vertexHook === "function"
      ? { key: "shadow-like-vertex", onBeforeCompile: vertexHook }
      : vertexHook;

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: opts.depthPacking ?? THREE.RGBADepthPacking,
    side: opts.side ?? material.side,
    alphaTest: opts.alphaTest ?? material.alphaTest,
  });

  const distanceMaterial = new THREE.MeshDistanceMaterial({
    side: opts.side ?? material.side,
    alphaTest: opts.alphaTest ?? material.alphaTest,
  });

  const sync = () => {
    const side = opts.side ?? material.side;
    const alphaTest = opts.alphaTest ?? material.alphaTest;
    const useAlphaTextures = alphaTest > 0 || Boolean(src.alphaMap);

    depthMaterial.side = side;
    depthMaterial.alphaTest = alphaTest;
    depthMaterial.map = useAlphaTextures ? (src.map ?? null) : null;
    depthMaterial.alphaMap = src.alphaMap ?? null;
    depthMaterial.displacementMap = src.displacementMap ?? null;
    if (src.displacementScale !== undefined) {
      depthMaterial.displacementScale = src.displacementScale;
    }
    if (src.displacementBias !== undefined) {
      depthMaterial.displacementBias = src.displacementBias;
    }
    depthMaterial.clippingPlanes = material.clippingPlanes;
    depthMaterial.clipShadows = material.clipShadows;
    depthMaterial.needsUpdate = true;

    distanceMaterial.side = side;
    distanceMaterial.alphaTest = alphaTest;
    distanceMaterial.map = useAlphaTextures ? (src.map ?? null) : null;
    distanceMaterial.alphaMap = src.alphaMap ?? null;
    distanceMaterial.displacementMap = src.displacementMap ?? null;
    if (src.displacementScale !== undefined) {
      distanceMaterial.displacementScale = src.displacementScale;
    }
    if (src.displacementBias !== undefined) {
      distanceMaterial.displacementBias = src.displacementBias;
    }
    distanceMaterial.clippingPlanes = material.clippingPlanes;
    distanceMaterial.clipShadows = material.clipShadows;
    distanceMaterial.needsUpdate = true;
  };

  sync();

  const depthHandle = addMaterialHook(depthMaterial, {
    ...resolvedHook,
    id: resolvedHook.id ? `${resolvedHook.id}:depth` : undefined,
    key: `${resolvedHook.key}:depth`,
  });
  const distanceHandle = addMaterialHook(distanceMaterial, {
    ...resolvedHook,
    id: resolvedHook.id ? `${resolvedHook.id}:distance` : undefined,
    key: `${resolvedHook.key}:distance`,
  });

  const attachedMeshes = new Set<THREE.Mesh>();

  const attach = (target: THREE.Object3D) => {
    const assign = (mesh: THREE.Mesh) => {
      mesh.customDepthMaterial = depthMaterial;
      mesh.customDistanceMaterial = distanceMaterial;
      attachedMeshes.add(mesh);
    };
    if (target instanceof THREE.Mesh) {
      assign(target);
      return;
    }
    target.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      if (mats.includes(material)) assign(obj);
    });
  };

  if (opts.target) attach(opts.target);

  let disposed = false;
  const result: ShadowLikeResult = {
    depthMaterial,
    distanceMaterial,
    attach,
    sync,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mesh of attachedMeshes) {
        if (mesh.customDepthMaterial === depthMaterial) {
          mesh.customDepthMaterial = undefined;
        }
        if (mesh.customDistanceMaterial === distanceMaterial) {
          mesh.customDistanceMaterial = undefined;
        }
      }
      attachedMeshes.clear();
      depthHandle.dispose();
      distanceHandle.dispose();
      depthMaterial.dispose();
      distanceMaterial.dispose();
      if (SHADOW_LIKE_ATTR_CACHE.get(material) === result) {
        SHADOW_LIKE_ATTR_CACHE.delete(material);
      }
    },
  };

  SHADOW_LIKE_ATTR_CACHE.set(material, result);
  return result;
}

export function getShadowLike(material: THREE.Material): ShadowLikeResult | undefined {
  return SHADOW_LIKE_ATTR_CACHE.get(material);
}

let discardDepthMat: THREE.MeshDepthMaterial | null = null;
let discardDistanceMat: THREE.MeshDistanceMaterial | null = null;

function getDiscardDepthMaterial(): THREE.MeshDepthMaterial {
  if (!discardDepthMat) {
    discardDepthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      depthWrite: false,
      colorWrite: false,
    });
    discardDepthMat.userData = { ...discardDepthMat.userData, shared: true };
    addMaterialHook(discardDepthMat, {
      id: "keep-out-of-depth-passes",
      key: "keep-out-of-depth-passes",
      onBeforeCompile(shader) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "void main() {",
          "void main() {\n  discard;",
        );
      },
    });
  }
  return discardDepthMat;
}

function getDiscardDistanceMaterial(): THREE.MeshDistanceMaterial {
  if (!discardDistanceMat) {
    discardDistanceMat = new THREE.MeshDistanceMaterial({
      depthWrite: false,
      colorWrite: false,
    });
    discardDistanceMat.userData = { ...discardDistanceMat.userData, shared: true };
    addMaterialHook(discardDistanceMat, {
      id: "keep-out-of-distance-passes",
      key: "keep-out-of-distance-passes",
      onBeforeCompile(shader) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "void main() {",
          "void main() {\n  discard;",
        );
      },
    });
  }
  return discardDistanceMat;
}

export interface KeepOutOfDepthPassesOptions {
  preserveDepthWrite?: boolean;
  preserveCastShadow?: boolean;
}

export function keepOutOfDepthPasses<T extends THREE.Object3D>(
  target: T,
  opts: KeepOutOfDepthPassesOptions = {},
): T {
  const depthMat = getDiscardDepthMaterial();
  const distMat = getDiscardDistanceMaterial();

  const applyToObject = (obj: THREE.Object3D) => {
    obj.userData.cannotReceiveAO = true;
    obj.userData.skipDepthPass = true;
    obj.userData.keepOutOfDepthPasses = true;
    if (!opts.preserveCastShadow) {
      obj.castShadow = false;
    }
    if (obj instanceof THREE.Mesh) {
      obj.customDepthMaterial = depthMat;
      obj.customDistanceMaterial = distMat;
      if (!opts.preserveDepthWrite) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m) m.depthWrite = false;
        }
      }
    }
  };

  target.traverse(applyToObject);
  return target;
}
