import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import {
  attachCloneOwnership,
  dedupActorSkeletons,
  disposeCachedPersonScenes,
  disposePersonClone,
  joinCloneOwnership,
  markSharedCacheAssets,
  releaseCloneOwnership,
  stripSharedUserData,
  type SharedCloneOwnership,
} from "./person";

declare global {
  var __gohansKtx2Loader: KTX2Loader | undefined;
}

const fract = (v: number): number => v - Math.floor(v);
const hash = (x: number, y: number): number =>
  fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);

export function lcgRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function noise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy) * (1 - u) + hash(ix + 1, iy) * u;
  const b = hash(ix, iy + 1) * (1 - u) + hash(ix + 1, iy + 1) * u;
  return (a * (1 - v) + b * v) * 2 - 1;
}

export function fbm(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x, y);
    [x, y] = [x * 1.62 + y * 1.18 + 17.3, -x * 1.18 + y * 1.62 - 9.1];
    amp *= 0.5;
  }
  return sum;
}

export const smooth = (x: number, from: number, to: number): number => {
  const k = THREE.MathUtils.clamp((x - from) / (to - from), 0, 1);
  return k * k * (3 - 2 * k);
};

export const lerp = THREE.MathUtils.lerp;

export function tapered(
  curve: THREE.Curve<THREE.Vector3>,
  rings: number,
  sides: number,
  radius: number,
  girth: (u: number) => number,
): THREE.TubeGeometry {
  const tube = new THREE.TubeGeometry(curve, rings, radius, sides);
  const at = tube.getAttribute("position");
  const p = new THREE.Vector3();
  for (let i = 0; i <= rings; i++) {
    const middle = curve.getPointAt(i / rings);
    for (let k = 0; k <= sides; k++) {
      const n = i * (sides + 1) + k;
      p.fromBufferAttribute(at, n)
        .sub(middle)
        .multiplyScalar(girth(i / rings))
        .add(middle);
      at.setXYZ(n, p.x, p.y, p.z);
    }
  }
  return tube;
}

export const roundTip = (from: number) => (u: number) =>
  u <= from ? 1 : Math.sqrt(Math.max(0, 1 - ((u - from) / (1 - from)) ** 2));

export const NOISE_GLSL = `
float nHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float nValue(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(nHash(i), nHash(i + vec2(1, 0)), f.x), mix(nHash(i + vec2(0, 1)), nHash(i + vec2(1, 1)), f.x), f.y);
}
float nFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * nValue(p); p = mat2(1.6, -1.2, 1.2, 1.6) * p + 7.7; a *= 0.5; }
  return s;
}
`;

export type ModelLoaderFn = (url: string, name?: string) => Promise<THREE.Object3D>;

interface CachedGltfEntry {
  promise: Promise<THREE.Object3D>;
  scene?: THREE.Object3D;
  evicted?: boolean;
  waiters: number;
  evictedGroup?: SharedCloneOwnership;
  evictedSentinel?: THREE.Object3D;
}

const gltfAssets = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
let appliedKtx2Loader: KTX2Loader | undefined;
const baseGltfCache = new Map<string, CachedGltfEntry>();
const gltfCleanupHooks = new Set<(keepUrls?: ReadonlySet<string>) => void>();

export function registerGltfAssetCleanup(fn: (keepUrls?: ReadonlySet<string>) => void): void {
  gltfCleanupHooks.add(fn);
}

function collectRemainingGltfScenes(): THREE.Object3D[] {
  const scenes: THREE.Object3D[] = [];
  for (const entry of baseGltfCache.values()) {
    if (entry.scene) scenes.push(entry.scene);
  }
  return scenes;
}

function attachEvictedGltfOwnership(entry: CachedGltfEntry, scene: THREE.Object3D): void {
  if (entry.evictedGroup) return;
  markSharedCacheAssets(scene);
  const sentinel = new THREE.Object3D();
  entry.evictedSentinel = sentinel;
  entry.evictedGroup = attachCloneOwnership(sentinel, () => {
    disposeCachedPersonScenes([scene], collectRemainingGltfScenes());
  });
}

function disposeEvictedGltfEntries(evicted: readonly CachedGltfEntry[]): void {
  const resolved: THREE.Object3D[] = [];
  for (const entry of evicted) {
    if (!entry.scene) continue;
    if (entry.waiters > 0) {
      attachEvictedGltfOwnership(entry, entry.scene);
    } else {
      resolved.push(entry.scene);
    }
  }
  if (resolved.length > 0) {
    disposeCachedPersonScenes(resolved, collectRemainingGltfScenes());
  }
}

export function evictGltfAsset(url: string): boolean {
  const entry = baseGltfCache.get(url);
  if (!entry) return false;
  entry.evicted = true;
  baseGltfCache.delete(url);
  disposeEvictedGltfEntries([entry]);
  return true;
}

export function releaseGltfAssets(keepUrls?: Iterable<string>): number {
  const keepSet = keepUrls !== undefined ? new Set(keepUrls) : undefined;
  const evicted: CachedGltfEntry[] = [];
  for (const [url, entry] of baseGltfCache.entries()) {
    if (keepSet && keepSet.has(url)) continue;
    entry.evicted = true;
    evicted.push(entry);
    baseGltfCache.delete(url);
  }
  if (evicted.length > 0) {
    disposeEvictedGltfEntries(evicted);
  }
  for (const hook of gltfCleanupHooks) hook(keepSet);
  return evicted.length;
}

function syncAssetKtx2Loader(): void {
  const globalLoader = globalThis.__gohansKtx2Loader;
  if (globalLoader !== appliedKtx2Loader) {
    gltfAssets.setKTX2Loader((globalLoader ?? null) as unknown as KTX2Loader);
    appliedKtx2Loader = globalLoader;
  }
}

function cloneAssetMaterials(root: THREE.Object3D): void {
  const cloned = new Map<THREE.Material, THREE.Material>();
  const cloneOne = (m: THREE.Material): THREE.Material => {
    const prev = cloned.get(m);
    if (prev) return prev;
    const copy = m.clone();
    stripSharedUserData(copy);
    cloned.set(m, copy);
    return copy;
  };
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (Array.isArray(o.material)) o.material = o.material.map(cloneOne);
    else if (o.material) o.material = cloneOne(o.material);
  });
}

export async function loadGltfAsset(
  url: string,
  name?: string,
  loadModel?: ModelLoaderFn,
): Promise<THREE.Object3D> {
  if (loadModel) return loadModel(url, name);
  let entry = baseGltfCache.get(url);
  if (!entry) {
    syncAssetKtx2Loader();
    const nextEntry: CachedGltfEntry = {
      promise: null as unknown as Promise<THREE.Object3D>,
      waiters: 0,
    };
    nextEntry.promise = gltfAssets
      .loadAsync(url)
      .then(({ scene, animations }) => {
        scene.animations = animations;
        scene.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
          o.castShadow = o.receiveShadow = true;
          for (const m of [o.material].flat()) {
            for (const v of Object.values(m)) {
              if (v instanceof THREE.Texture) v.anisotropy = 8;
            }
          }
        });
        dedupActorSkeletons(scene);
        if (!nextEntry.evicted) {
          markSharedCacheAssets(scene);
          nextEntry.scene = scene;
        } else if (nextEntry.waiters <= 0) {
          disposeCachedPersonScenes([scene], collectRemainingGltfScenes());
        } else {
          attachEvictedGltfOwnership(nextEntry, scene);
        }
        return scene;
      })
      .catch((err) => {
        if (baseGltfCache.get(url) === nextEntry) baseGltfCache.delete(url);
        throw err;
      });
    baseGltfCache.set(url, nextEntry);
    entry = nextEntry;
  }
  entry.waiters++;
  let root: THREE.Object3D | undefined;
  try {
    const template = await entry.promise;
    root = clone(template);
    dedupActorSkeletons(root);
    root.animations = template.animations.slice();
    cloneAssetMaterials(root);
    if (entry.evictedGroup) joinCloneOwnership(entry.evictedGroup, root);
    root.name = name ?? url.split("/").pop()!;
    return root;
  } catch (err) {
    if (root) disposePersonClone(root);
    throw err;
  } finally {
    entry.waiters--;
    if (entry.waiters === 0 && entry.evictedSentinel) {
      const sentinel = entry.evictedSentinel;
      entry.evictedSentinel = undefined;
      releaseCloneOwnership(sentinel);
    }
  }
}
