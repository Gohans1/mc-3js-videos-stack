import * as THREE from "three";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";

import { getSurfaceTextureLoader, loadTexture } from "./assets";
import { createCanvasTexture } from "./canvas";
import { bakeBoxProbe, bakeSceneProbe, type EnvironmentHandle } from "./lights";
import { withSharedShadows } from "./shadow-frame";
import type { Vec3 } from "./lights-meta";
import {
  addMaterialHook,
  getMaterialHookUniforms,
  hasMaterialHook,
  removeMaterialHook,
} from "./material-hooks";
import { applyBoxProjectedIBL, type BoxProjectedIBLProbe } from "./shaders";

export interface BounceLightOptions {
  center: Vec3;
  size: Vec3;
  spacing?: number | Vec3;
  bounces?: number;
  cubemapSize?: number;
  inset?: number | Vec3;
  hide?: readonly THREE.Object3D[];
  sky?: THREE.DataTexture;
  far?: number;
  plainSurfaces?: boolean;
  lampsInBounce?: number;
}

export interface TwoBounceRoomEnvOptions {
  position?: Vec3;
  bounces?: number;
  sigma?: number;
  near?: number;
  far?: number;
  size?: number;
  hide?: readonly THREE.Object3D[];
  plainSurfaces?: boolean;
  lampsInBounce?: number;
  environmentIntensity?: number;
}

export interface BounceLight {
  grid: LightProbeGridWebGL;
  dispose(): void;
}

const MAX_PROBES = 4096;
const PROBES_PER_SLICE = 128;

export const bounceBake: {
  skip?: boolean;
  onSlice?: (label: string) => void;
  onBaked?: (label: string, seconds: number) => void;
  onReused?: (label: string) => void;
  store?: { load(id: string): Float32Array | undefined; save(id: string, atlas: Float32Array): void };
} = {};
let storedBakes = 0;
const SKY_SUN_QUANTILE = 0.999;

export function capSkySun(sky: THREE.DataTexture, quantile = SKY_SUN_QUANTILE): () => void {
  const img = sky.image as { data?: unknown; width?: number; height?: number } | null | undefined;
  const data = img?.data;
  if (!data || !(img?.width && img.width > 0) || !(img?.height && img.height > 0)) {
    throw new Error(
      "capSkySun requires a live equirect texture with pixel data; pass { keepEquirect: true } to loadSky when using backdrop: 'none'",
    );
  }
  if (!(data instanceof Uint16Array || data instanceof Float32Array)) {
    throw new Error("capSkySun needs a half-float or float RGBA equirect (HDRLoader output)");
  }
  const half = data instanceof Uint16Array;
  const read = (i: number) => (half ? THREE.DataUtils.fromHalfFloat(data[i]!) : data[i]!);
  const write = (i: number, v: number) => {
    data[i] = half ? THREE.DataUtils.toHalfFloat(v) : v;
  };
  const pixels = data.length / 4;
  const luminance = new Float32Array(pixels);
  for (let p = 0; p < pixels; p++) {
    luminance[p] = 0.2126 * read(4 * p) + 0.7152 * read(4 * p + 1) + 0.0722 * read(4 * p + 2);
  }
  const cap = luminance.slice().sort()[Math.min(pixels - 1, Math.floor(pixels * quantile))]!;
  const original = data.slice();
  for (let p = 0; p < pixels; p++) {
    const l = luminance[p]!;
    if (!(l > cap)) continue;
    const k = cap / l;
    for (let c = 0; c < 3; c++) write(4 * p + c, read(4 * p + c) * k);
  }
  sky.needsUpdate = true;
  return () => {
    data.set(original);
    sky.needsUpdate = true;
  };
}

interface PlainSurfaceCache {
  bySource: WeakMap<THREE.MeshStandardMaterial, THREE.MeshLambertMaterial>;
  owned: Set<THREE.MeshLambertMaterial>;
}

function syncPlainSurfaceMaterial(
  lambert: THREE.MeshLambertMaterial,
  m: THREE.MeshStandardMaterial,
  lampScale: number,
): void {
  const nextEmissiveIntensity = m.emissiveMap ? 0 : m.emissiveIntensity * lampScale;
  const needsRecompile =
    Boolean(lambert.map) !== Boolean(m.map) ||
    Boolean(lambert.emissiveMap) !== Boolean(m.emissiveMap) ||
    Boolean(lambert.alphaMap) !== Boolean(m.alphaMap) ||
    lambert.alphaTest !== m.alphaTest ||
    lambert.side !== m.side ||
    lambert.vertexColors !== m.vertexColors;
  lambert.name = m.name;
  lambert.color.copy(m.color);
  lambert.map = m.map;
  lambert.emissive.copy(m.emissive);
  lambert.emissiveMap = m.emissiveMap;
  lambert.emissiveIntensity = nextEmissiveIntensity;
  lambert.alphaMap = m.alphaMap;
  lambert.alphaTest = m.alphaTest;
  lambert.transparent = m.transparent;
  lambert.opacity = m.opacity;
  lambert.side = m.side;
  lambert.vertexColors = m.vertexColors;
  if (needsRecompile) {
    lambert.needsUpdate = true;
  }
}

function applyPlainSurfaces(
  scene: THREE.Scene,
  lampsInBounce = 1,
  cache?: PlainSurfaceCache,
): () => void {
  const lampScale = Number.isFinite(lampsInBounce) ? Math.max(0, lampsInBounce) : 1;
  const swapped = new Map<THREE.Material, THREE.MeshLambertMaterial>();
  const swapOne = (m: THREE.Material): THREE.Material => {
    if (!(m instanceof THREE.MeshStandardMaterial)) return m;
    const prev = swapped.get(m);
    if (prev) return prev;
    const cached = cache?.bySource.get(m);
    if (cached) {
      syncPlainSurfaceMaterial(cached, m, lampScale);
      swapped.set(m, cached);
      return cached;
    }
    const emissiveIntensity = m.emissiveMap ? 0 : m.emissiveIntensity * lampScale;
    const lambert = new THREE.MeshLambertMaterial({
      name: m.name,
      color: m.color.clone(),
      map: m.map,
      emissive: m.emissive.clone(),
      emissiveMap: m.emissiveMap,
      emissiveIntensity,
      alphaMap: m.alphaMap,
      alphaTest: m.alphaTest,
      transparent: m.transparent,
      opacity: m.opacity,
      side: m.side,
      vertexColors: m.vertexColors,
    });
    if (cache) {
      cache.bySource.set(m, lambert);
      cache.owned.add(lambert);
    }
    swapped.set(m, lambert);
    return lambert;
  };
  const changed: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  const hiddenTransparent: THREE.Mesh[] = [];
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (o.visible && mats.length > 0 && mats.every((m) => m.transparent)) {
      hiddenTransparent.push(o);
      o.visible = false;
      return;
    }
    if (!mats.some((m) => m instanceof THREE.MeshStandardMaterial)) return;
    changed.push([o, o.material]);
    o.material = Array.isArray(o.material) ? o.material.map(swapOne) : swapOne(o.material);
  });
  return () => {
    for (const [o, m] of changed) o.material = m;
    for (const o of hiddenTransparent) o.visible = true;
    if (!cache) {
      for (const lambert of swapped.values()) lambert.dispose();
    }
  };
}

const gpuName = (gl: WebGLRenderingContext | WebGL2RenderingContext | undefined): string => {
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  return info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
};

const showsVideo = (scene: THREE.Scene): boolean => {
  let found = false;
  scene.traverseVisible((o) => {
    for (const m of [(o as THREE.Mesh).material].flat()) {
      if (!m) continue;
      const uniforms = Object.values((m as THREE.ShaderMaterial).uniforms ?? {}).map((u) => u.value);
      if ([...Object.values(m), ...uniforms].some((v) => (v as THREE.VideoTexture)?.isVideoTexture))
        found = true;
    }
  });
  return found;
};

function readAtlas(renderer: THREE.WebGLRenderer, texture: THREE.Texture): Float32Array {
  const { width, height, depth } = texture.image as { width: number; height: number; depth: number };
  const copy = new THREE.WebGL3DRenderTarget(width, height, depth, {
    type: THREE.FloatType,
    depthBuffer: false,
  });
  const previous = renderer.getRenderTarget();
  const atlas = new Float32Array(width * height * depth * 4);
  const layer = width * height * 4;
  try {
    renderer.initRenderTarget(copy);
    const whole = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(width, height, depth));
    renderer.copyTextureToTexture(texture, copy.texture, whole);
    for (let z = 0; z < depth; z++) {
      renderer.setRenderTarget(copy, z);
      const into = atlas.subarray(z * layer, (z + 1) * layer);
      renderer.readRenderTargetPixels(copy, 0, 0, width, height, into);
    }
  } finally {
    renderer.setRenderTarget(previous);
    copy.dispose();
  }
  return atlas;
}

function allocateGridTexture(renderer: THREE.WebGLRenderer, grid: LightProbeGridWebGL) {
  grid.bake(renderer, new THREE.Scene(), { cubemapSize: 4, count: 1 });
}

function writeAtlas(renderer: THREE.WebGLRenderer, grid: LightProbeGridWebGL, atlas: Float32Array) {
  allocateGridTexture(renderer, grid);
  const { width, height, depth } = grid.texture!.image as { width: number; height: number; depth: number };
  const source = new THREE.Data3DTexture(atlas, width, height, depth);
  source.type = THREE.FloatType;
  source.needsUpdate = true;
  renderer.copyTextureToTexture(source, grid.texture!);
  source.dispose();
}

export function bakeBounceLight(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  opts: BounceLightOptions,
): BounceLight {
  const spacing: Vec3 =
    typeof opts.spacing === "object"
      ? opts.spacing
      : [opts.spacing ?? 1, opts.spacing ?? 1, opts.spacing ?? 1];
  const insetVec: Vec3 =
    typeof opts.inset === "number"
      ? [opts.inset, opts.inset, opts.inset]
      : (opts.inset ?? [0, 0, 0]);
  const effectiveSize = opts.size.map((s, i) =>
    Math.max(0.05, s - 2 * (insetVec[i] ?? 0)),
  ) as Vec3;
  const counts = effectiveSize.map((s, i) =>
    Math.max(2, Math.round(s / Math.max(0.1, spacing[i]!))),
  ) as Vec3;
  const total = counts[0] * counts[1] * counts[2];
  if (total > MAX_PROBES) {
    throw new Error(
      `bakeBounceLight: ${counts.join("x")} = ${total} probes is over ${MAX_PROBES}; raise spacing or bake one room per grid`,
    );
  }
  const cubemapSize = Math.max(4, Math.round(opts.cubemapSize ?? 16));
  const grid = new LightProbeGridWebGL(...effectiveSize, ...counts);
  grid.name = "Bounce light";
  grid.position.set(...opts.center);
  scene.add(grid);
  const environment = scene.environment;
  const hidden = (opts.hide ?? []).filter((o) => o.visible);
  const restoreSky = opts.sky ? capSkySun(opts.sky) : () => {};
  let restorePlain = () => {};
  let baked = false;
  try {
    scene.environment = null;
    for (const o of hidden) o.visible = false;
    if (opts.plainSurfaces) restorePlain = applyPlainSurfaces(scene, opts.lampsInBounce ?? 1);
    if (!bounceBake.skip) {
      const label = `bounce light ${counts.join("x")}`;
      const passes = (opts.bounces ?? 2) + 1;
      const started = performance.now();
      const gl = renderer.getContext?.();
      const texel = new Uint8Array(4);
      const far = opts.far ?? 60;
      const store = bounceBake.store && !showsVideo(scene) ? bounceBake.store : undefined;
      const id = store
        ? JSON.stringify([++storedBakes, counts, opts.center, effectiveSize, passes, cubemapSize, far, gpuName(gl)])
        : "";
      const kept = store?.load(id);
      if (kept) {
        writeAtlas(renderer, grid, kept);
        bounceBake.onReused?.(label);
      } else {
        for (let pass = 0; pass < passes; pass++)
          for (let start = 0; start < total; start += PROBES_PER_SLICE) {
            const count = Math.min(PROBES_PER_SLICE, total - start);
            grid.bake(renderer, scene, { cubemapSize, near: 0.05, far, pass, start, count });
            gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, texel);
            bounceBake.onSlice?.(`${label} pass ${pass + 1}/${passes}, probe ${start + count}/${total}`);
          }
        bounceBake.onBaked?.(label, (performance.now() - started) / 1000);
        store?.save(id, readAtlas(renderer, grid.texture!));
      }
    }
    baked = true;
  } finally {
    restorePlain();
    restoreSky();
    for (const o of hidden) o.visible = true;
    scene.environment = environment;
    if (!baked) {
      scene.remove(grid);
      grid.dispose();
    }
  }
  return {
    grid,
    dispose() {
      scene.remove(grid);
      grid.dispose();
    },
  };
}

export function bakeTwoBounceRoomEnv(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  opts: TwoBounceRoomEnvOptions = {},
): EnvironmentHandle {
  const bounces = Math.max(1, Math.round(opts.bounces ?? 2));
  const prevEnv = scene.environment;
  const prevIntensity = scene.environmentIntensity;
  const hidden = (opts.hide ?? []).filter((o) => o.visible);
  let restorePlain = () => {};
  let current: EnvironmentHandle | null = null;
  const disposeCurrent = () => {
    current?.dispose();
    current = null;
  };
  try {
    for (const o of hidden) o.visible = false;
    if (opts.plainSurfaces) restorePlain = applyPlainSurfaces(scene, opts.lampsInBounce ?? 1);
    if (typeof opts.environmentIntensity === "number" && Number.isFinite(opts.environmentIntensity)) {
      scene.environmentIntensity = Math.max(0, opts.environmentIntensity);
    }
    const baked = withSharedShadows(renderer, () => {
      for (let i = 0; i < bounces; i++) {
        scene.environment = current ? current.texture : null;
        const next = bakeSceneProbe(renderer, scene, {
          position: opts.position ?? [0, 1.5, 0],
          sigma: opts.sigma ?? 0.01,
          near: opts.near ?? 0.05,
          far: opts.far ?? 30,
          size: opts.size ?? 256,
        });
        current?.dispose();
        current = next;
      }
      return current!;
    });
    return baked;
  } catch (err) {
    disposeCurrent();
    throw err;
  } finally {
    restorePlain();
    for (const o of hidden) o.visible = true;
    scene.environment = prevEnv;
    scene.environmentIntensity = prevIntensity;
  }
}

export interface RoomLightFieldSpec {
  min: Vec3;
  max: Vec3;
  probe: Vec3;
  spacing: number;
  far?: number;
  bounces?: number;
  cubemapSize?: number;
  resolution?: number;
  probeOffWall?: number;
  plainSurfaces?: boolean;
  lampsInBounce?: number;
  hide?: readonly THREE.Object3D[];
}

export interface RoomLightField {
  grid: BounceLight;
  reflection: EnvironmentHandle;
  box: THREE.Box3;
  dispose: () => void;
}

const IBL_DIFFUSE_HOOK_ID = "room-ibl-diffuse";

export function applyIblDiffuseScale(
  material: THREE.MeshStandardMaterial,
  initialScale = 1,
): { value: number } {
  if (!hasMaterialHook(material, IBL_DIFFUSE_HOOK_ID)) {
    const amount = { value: Number.isFinite(initialScale) ? initialScale : 1 };
    addMaterialHook(material, {
      id: IBL_DIFFUSE_HOOK_ID,
      key: IBL_DIFFUSE_HOOK_ID,
      uniforms: { uIblDiffuse: amount },
      onBeforeCompile(shader) {
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform float uIblDiffuse;")
          .replace(
            "#include <lights_fragment_maps>",
            "#include <lights_fragment_maps>\niblIrradiance *= uIblDiffuse;",
          );
      },
    });
  }
  const live = getMaterialHookUniforms(material).uIblDiffuse as { value: number };
  material.userData.iblDiffuse = live;
  return live;
}

function collectStandardMaterials(root: THREE.Object3D): Set<THREE.MeshStandardMaterial> {
  const found = new Set<THREE.MeshStandardMaterial>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) {
      if (m instanceof THREE.MeshStandardMaterial) found.add(m);
    }
  });
  return found;
}

export function bakeRoomField(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  spec: RoomLightFieldSpec,
): RoomLightField {
  const box = new THREE.Box3(new THREE.Vector3(...spec.min), new THREE.Vector3(...spec.max));
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3()).toArray() as Vec3;
  const offWall = Math.max(0, spec.probeOffWall ?? 0.15);
  const safeSpacing = Math.max(0.1, spec.spacing);

  const axisExtent = (room: number): [number, number] => {
    const inner = Math.max(0.2, room - 2 * offWall);
    const probes = Math.max(2, Math.round(inner / safeSpacing) + 1);
    const cell = inner / (probes - 1);
    const spread = Math.max(room, cell * probes);
    return [spread, spread / probes];
  };

  const [sx, cx] = axisExtent(size.x);
  const [sy, cy] = axisExtent(size.y);
  const [sz, cz] = axisExtent(size.z);

  const grid = bakeBounceLight(renderer, scene, {
    center: centre,
    size: [sx, sy, sz],
    spacing: [cx, cy, cz],
    bounces: spec.bounces ?? 2,
    cubemapSize: spec.cubemapSize ?? 12,
    far: spec.far ?? 16,
    plainSurfaces: spec.plainSurfaces ?? true,
    lampsInBounce: spec.lampsInBounce,
    hide: spec.hide,
  });

  const prevEnv = scene.environment;
  const hidden = (spec.hide ?? []).filter((o) => o.visible);
  let reflection: EnvironmentHandle;
  try {
    scene.environment = null;
    for (const o of hidden) o.visible = false;
    reflection = bakeBoxProbe(renderer, scene, {
      center: centre,
      size: [size.x, size.y, size.z],
      probePos: spec.probe,
      near: 0.05,
      far: spec.far ?? 30,
      resolution: spec.resolution ?? 256,
    });
  } catch (err) {
    grid.dispose();
    throw err;
  } finally {
    for (const o of hidden) o.visible = true;
    scene.environment = prevEnv;
  }
  scene.remove(grid.grid);

  let disposed = false;
  return {
    grid,
    reflection,
    box,
    dispose() {
      if (disposed) return;
      disposed = true;
      grid.dispose();
      reflection.dispose();
    },
  };
}

export type RoomFieldBinder = ((room: RoomLightField | null) => void) & {
  dispose: () => void;
};

export function furnishRoomField(
  root: THREE.Object3D,
  spec: Pick<RoomLightFieldSpec, "min" | "max" | "probe">,
  strength = 1,
): RoomFieldBinder {
  const box = new THREE.Box3(
    new THREE.Vector3(...spec.min),
    new THREE.Vector3(...spec.max),
  ).expandByScalar(0.12);
  root.updateMatrixWorld(true);
  const inside: THREE.Mesh[] = [];
  const outside = new Set<THREE.Material>();
  const centre = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    centre.copy(o.geometry.boundingSphere!.center).applyMatrix4(o.matrixWorld);
    if (box.containsPoint(centre)) inside.push(o);
    else for (const m of [o.material].flat()) outside.add(m);
  });

  const own = new Map<THREE.Material, THREE.Material>();
  const clonedMaterials = new Set<THREE.MeshStandardMaterial>();
  const replacedMeshes: { mesh: THREE.Mesh; prev: THREE.Material | THREE.Material[] }[] = [];
  const mine = (m: THREE.Material) => {
    if (!(m instanceof THREE.MeshStandardMaterial)) return m;
    if (!own.has(m)) {
      if (outside.has(m)) {
        const copy = m.clone();
        const nextUserData = { ...copy.userData };
        delete nextUserData.shared;
        delete nextUserData.cached;
        delete nextUserData.isPersistent;
        copy.userData = nextUserData;
        clonedMaterials.add(copy);
        own.set(m, copy);
      } else {
        own.set(m, m);
      }
    }
    return own.get(m)!;
  };
  for (const o of inside) {
    const prev = o.material;
    const next = Array.isArray(prev) ? prev.map(mine) : mine(prev);
    const changed = Array.isArray(prev)
      ? Array.isArray(next) && next.some((mat, i) => mat !== prev[i])
      : next !== prev;
    if (changed) {
      replacedMeshes.push({ mesh: o, prev });
      o.material = next;
    }
  }
  const materials = [...own.values()].filter(
    (m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial,
  );
  const bounds: BoxProjectedIBLProbe = {
    boxMin: new THREE.Vector3(...spec.min),
    boxMax: new THREE.Vector3(...spec.max),
    probePos: new THREE.Vector3(...spec.probe),
  };
  const tracked = materials.map((m) => {
    const origEnvMap = m.envMap;
    const origEnvMapIntensity = m.envMapIntensity;
    const addedBoxIbl = !hasMaterialHook(m, "box-projected-ibl");
    const addedDiffuse = !hasMaterialHook(m, IBL_DIFFUSE_HOOK_ID);
    applyBoxProjectedIBL(m, bounds);
    m.envMapIntensity *= strength;
    const diffuse = applyIblDiffuseScale(m);
    return { m, origEnvMap, origEnvMapIntensity, addedBoxIbl, addedDiffuse, diffuse };
  });
  let disposed = false;
  const apply = (room: RoomLightField | null) => {
    if (disposed) return;
    const nextEnv = room?.reflection.texture ?? null;
    for (const entry of tracked) {
      const prevEnv = entry.m.envMap;
      entry.m.envMap = nextEnv;
      if ((prevEnv == null) !== (nextEnv == null)) entry.m.needsUpdate = true;
      entry.diffuse.value = room ? 0 : 1;
    }
  };
  return Object.assign(apply, {
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const { mesh, prev } of replacedMeshes) {
        mesh.material = prev;
      }
      replacedMeshes.length = 0;
      for (const entry of tracked) {
        const isCloned = clonedMaterials.has(entry.m);
        if (isCloned || entry.addedBoxIbl) removeMaterialHook(entry.m, "box-projected-ibl");
        if (isCloned || entry.addedDiffuse) {
          removeMaterialHook(entry.m, IBL_DIFFUSE_HOOK_ID);
          if (entry.m.userData?.iblDiffuse === entry.diffuse) {
            delete entry.m.userData.iblDiffuse;
          }
        }
        if (isCloned) {
          entry.m.envMap = null;
          entry.m.dispose();
        } else {
          const prevEnv = entry.m.envMap;
          entry.m.envMap = entry.origEnvMap;
          entry.m.envMapIntensity = entry.origEnvMapIntensity;
          if ((prevEnv == null) !== (entry.origEnvMap == null)) entry.m.needsUpdate = true;
        }
      }
      clonedMaterials.clear();
    },
  });
}

export function followRoomFields(
  object: THREE.Object3D,
): (room: RoomLightField | null) => void {
  const materials = [...collectStandardMaterials(object)].map((m) => ({
    m,
    diffuse: applyIblDiffuseScale(m),
  }));
  return (room) => {
    const nextEnv = room?.reflection.texture ?? null;
    for (const { m, diffuse } of materials) {
      const prevEnv = m.envMap;
      m.envMap = nextEnv;
      if ((prevEnv == null) !== (nextEnv == null)) m.needsUpdate = true;
      diffuse.value = room ? 0 : 1;
    }
  };
}

export interface StreetFieldOptions {
  near?: number;
  far?: number;
  size?: number;
  sigma?: number;
  hide?: readonly THREE.Object3D[];
}

export function bakeStreetField(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  at: Vec3,
  opts: StreetFieldOptions = {},
): EnvironmentHandle {
  const hidden = (opts.hide ?? []).filter((o) => o.visible);
  try {
    for (const o of hidden) o.visible = false;
    return bakeSceneProbe(renderer, scene, {
      position: at,
      near: opts.near ?? 0.1,
      far: opts.far ?? 300,
      size: opts.size ?? 256,
      sigma: opts.sigma ?? 0.01,
    });
  } finally {
    for (const o of hidden) o.visible = true;
  }
}

export interface PolishedProbeOptions {
  irradianceScale?: number;
  zeroDirectSpecular?: boolean;
}

export interface PrewarmShadersOptions {
  flushReadback?: boolean;
}

export async function prewarmShaders(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: PrewarmShadersOptions = {},
): Promise<void> {
  if (!renderer || (typeof renderer.compileAsync !== "function" && typeof renderer.compile !== "function")) {
    return;
  }
  const prevTarget = typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
  const dummyTarget = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    stencilBuffer: false,
  });
  let readTarget: THREE.WebGLRenderTarget | null = null;
  try {
    if (typeof renderer.setRenderTarget === "function") {
      renderer.setRenderTarget(dummyTarget);
    }
    if (typeof renderer.compileAsync === "function") {
      await renderer.compileAsync(scene, camera);
    } else {
      renderer.compile(scene, camera);
    }
    if (opts.flushReadback && typeof renderer.render === "function") {
      readTarget = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
      });
      if (typeof renderer.setRenderTarget === "function") {
        renderer.setRenderTarget(readTarget);
      }
      renderer.render(scene, camera);
      const pixel = new Uint8Array(4);
      if (typeof renderer.readRenderTargetPixels === "function") {
        renderer.readRenderTargetPixels(readTarget, 0, 0, 1, 1, pixel);
      } else if (typeof renderer.getContext === "function") {
        const gl = renderer.getContext() as { readPixels?: (...args: unknown[]) => void } | null;
        if (gl && typeof gl.readPixels === "function") {
          gl.readPixels(0, 0, 1, 1, 0x1908, 0x1401, pixel);
        }
      }
    }
  } finally {
    if (typeof renderer.setRenderTarget === "function") {
      renderer.setRenderTarget(prevTarget);
    }
    readTarget?.dispose();
    dummyTarget.dispose();
  }
}

export function createPolishedProbe(
  material: THREE.MeshStandardMaterial,
  bounds: BoxProjectedIBLProbe,
  opts: PolishedProbeOptions = {},
): THREE.MeshStandardMaterial {
  const irradianceScale = Math.max(0, opts.irradianceScale ?? 0.3);
  const zeroDirectSpecular = opts.zeroDirectSpecular ?? true;
  applyBoxProjectedIBL(material, bounds);
  addMaterialHook(material, {
    id: "polished-mirror-probe",
    key: "polished-mirror-probe",
    priority: 10,
    uniforms: {
      uPolishedIrradianceDelta: { value: irradianceScale - 1 },
      uPolishedDirectSpecScale: { value: zeroDirectSpecular ? 0 : 1 },
    },
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform float uPolishedIrradianceDelta;\nuniform float uPolishedDirectSpecScale;",
        )
        .replace(
          "#include <lights_fragment_maps>",
          `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
	#if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
		iblIrradiance += uPolishedIrradianceDelta * getIBLIrradiance( geometryNormal );
	#endif
#endif`,
        )
        .replace(
          "#include <lights_fragment_end>",
          "#include <lights_fragment_end>\nreflectedLight.directSpecular *= uPolishedDirectSpecScale;",
        );
    },
  });
  return material;
}

export const mirrorRoomProbe = createPolishedProbe;

export interface DirectionalLightMapOptions {
  skyHalfUvOffset?: number;
  momentStrength?: number;
  indirectScale?: number;
}

const DIRECTIONAL_LIGHTMAP_GLSL = `
uniform float uDirLightMapHalfOffset;
uniform float uDirLightMapMomentStrength;
uniform float uDirLightMapIndirect;

float fsDirLightMapMoment(vec3 surfPos, vec3 baseN, vec3 detailN, vec2 lmUv, vec2 encSlope, float strength) {
  vec3 dp1 = dFdx( surfPos );
  vec3 dp2 = dFdy( surfPos );
  vec2 duv1 = dFdx( lmUv );
  vec2 duv2 = dFdy( lmUv );
  vec3 dp2p = cross( dp2, baseN );
  vec3 dp1p = cross( baseN, dp1 );
  vec3 tanU = dp2p * duv1.x + dp1p * duv2.x;
  vec3 tanV = dp2p * duv1.y + dp1p * duv2.y;
  float len2 = max( dot( tanU, tanU ), dot( tanV, tanV ) );
  if ( len2 <= 1e-10 ) return 1.0;
  float invMax = inversesqrt( len2 );
  vec3 lmDir = normalize( baseN + ( tanU * encSlope.x + tanV * encSlope.y ) * invMax );
  float facing = ( dot( detailN, lmDir ) - dot( baseN, lmDir ) ) * strength;
  return clamp( 1.0 + 0.68 * facing, 0.23, 2.25 );
}
`;

export function applyDirectionalLightMap<T extends THREE.Material>(
  material: T,
  opts: DirectionalLightMapOptions = {},
): T {
  if (hasMaterialHook(material, "directional-lightmap")) return material;

  const skyHalfUvOffset = Math.max(0, Number.isFinite(opts.skyHalfUvOffset) ? opts.skyHalfUvOffset! : 0.5);
  const momentStrength = Math.max(0, Number.isFinite(opts.momentStrength) ? opts.momentStrength! : 1.0);
  const indirectScale = Math.max(0, Number.isFinite(opts.indirectScale) ? opts.indirectScale! : 1.0);

  addMaterialHook(material, {
    id: "directional-lightmap",
    key: "directional-lightmap",
    priority: 20,
    uniforms: {
      uDirLightMapHalfOffset: { value: skyHalfUvOffset },
      uDirLightMapMomentStrength: { value: momentStrength },
      uDirLightMapIndirect: { value: indirectScale },
    },
    onBeforeCompile(shader) {
      let frag = shader.fragmentShader;
      if (frag.includes("#include <lightmap_pars_fragment>")) {
        frag = frag.replace(
          "#include <lightmap_pars_fragment>",
          `#include <lightmap_pars_fragment>\n${DIRECTIONAL_LIGHTMAP_GLSL}`,
        );
      } else if (frag.includes("#include <uv_pars_fragment>")) {
        frag = frag.replace(
          "#include <uv_pars_fragment>",
          `#include <uv_pars_fragment>\n${DIRECTIONAL_LIGHTMAP_GLSL}`,
        );
      } else {
        frag = frag.replace("#include <common>", `#include <common>\n${DIRECTIONAL_LIGHTMAP_GLSL}`);
      }
      const lmBlock = `vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		vec3 lightMapIrradiance;
		if ( uDirLightMapHalfOffset > 0.001 ) {
			vec4 lmBounce = texture2D( lightMap, vLightMapUv + vec2( 0.0, uDirLightMapHalfOffset ) );
			vec2 lmEncSlope = ( vec2( lightMapTexel.a, lmBounce.a ) * 255.0 - 128.0 ) / 63.0;
			float lmMoment = fsDirLightMapMoment( geometryPosition, nonPerturbedNormal, geometryNormal, vLightMapUv, lmEncSlope, uDirLightMapMomentStrength );
			vec3 lmIrr = 2.0 * ( lightMapTexel.rgb * lightMapTexel.rgb + lmBounce.rgb * lmBounce.rgb * uDirLightMapIndirect );
			lightMapIrradiance = lmIrr * lmMoment * lightMapIntensity;
		} else {
			float lmSingle = ( lightMapTexel.a * 255.0 - 128.0 ) / 63.0;
			float lmMoment = fsDirLightMapMoment( geometryPosition, nonPerturbedNormal, geometryNormal, vLightMapUv, vec2( lmSingle, lmSingle ), uDirLightMapMomentStrength );
			lightMapIrradiance = lightMapTexel.rgb * lmMoment * lightMapIntensity;
		}
		irradiance += lightMapIrradiance;`;

      const patchedMaps = THREE.ShaderChunk.lights_fragment_maps.replace(
        /vec4 lightMapTexel\s*=[\s\S]*?irradiance\s*\+=\s*lightMapIrradiance;/,
        lmBlock,
      );
      if (frag.includes("#include <lights_fragment_maps>")) {
        frag = frag.replace(
          "#include <lights_fragment_maps>",
          `${patchedMaps}\n/*fs-after:lights_fragment_maps*/`,
        );
      }
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export type RoomProbeBounds =
  | THREE.Box3
  | { min: Vec3 | THREE.Vector3; max: Vec3 | THREE.Vector3 }
  | { box: THREE.Box3 };

export interface RoomClampedProbeOptions {
  margin?: number;
}

function resolveRoomProbeMinMax(
  bounds: RoomProbeBounds,
  margin = 0,
): { min: THREE.Vector3; max: THREE.Vector3 } {
  const safeMargin = Number.isFinite(margin) ? margin : 0;
  let bMin: THREE.Vector3;
  let bMax: THREE.Vector3;
  if (bounds instanceof THREE.Box3) {
    bMin = bounds.min.clone();
    bMax = bounds.max.clone();
  } else if ("box" in bounds) {
    bMin = bounds.box.min.clone();
    bMax = bounds.box.max.clone();
  } else {
    bMin = bounds.min instanceof THREE.Vector3 ? bounds.min.clone() : new THREE.Vector3(...bounds.min);
    bMax = bounds.max instanceof THREE.Vector3 ? bounds.max.clone() : new THREE.Vector3(...bounds.max);
  }
  const min = new THREE.Vector3(
    Math.min(bMin.x, bMax.x) - safeMargin,
    Math.min(bMin.y, bMax.y) - safeMargin,
    Math.min(bMin.z, bMax.z) - safeMargin,
  );
  const max = new THREE.Vector3(
    Math.max(bMin.x, bMax.x) + safeMargin,
    Math.max(bMin.y, bMax.y) + safeMargin,
    Math.max(bMin.z, bMax.z) + safeMargin,
  );
  if (min.x > max.x) min.x = max.x = (min.x + max.x) * 0.5;
  if (min.y > max.y) min.y = max.y = (min.y + max.y) * 0.5;
  if (min.z > max.z) min.z = max.z = (min.z + max.z) * 0.5;
  return { min, max };
}

export function applyRoomClampedProbe<T extends THREE.Material>(
  material: T,
  bounds: RoomProbeBounds,
  opts: RoomClampedProbeOptions = {},
): T {
  const { min, max } = resolveRoomProbeMinMax(bounds, opts.margin ?? 0);
  if (hasMaterialHook(material, "room-clamped-probe")) {
    const u = getMaterialHookUniforms(material);
    if (u.uRoomProbeMin?.value instanceof THREE.Vector3) u.uRoomProbeMin.value.copy(min);
    if (u.uRoomProbeMax?.value instanceof THREE.Vector3) u.uRoomProbeMax.value.copy(max);
    return material;
  }

  addMaterialHook(material, {
    id: "room-clamped-probe",
    key: "room-clamped-probe",
    priority: 15,
    uniforms: {
      uRoomProbeMin: { value: min },
      uRoomProbeMax: { value: max },
    },
    onBeforeCompile(shader) {
      let frag = shader.fragmentShader.replace(
        "#include <common>",
        "#include <common>\nuniform vec3 uRoomProbeMin;\nuniform vec3 uRoomProbeMax;",
      );
      const beginChunk = THREE.ShaderChunk.lights_fragment_begin;
      const patchedBegin = beginChunk.replace(
        /(vec3\s+probeWorldPos\s*=[^;]+;)/,
        "$1\n\t\tprobeWorldPos = clamp( probeWorldPos, uRoomProbeMin, uRoomProbeMax );",
      );
      if (frag.includes("#include <lights_fragment_begin>")) {
        frag = frag.replace(
          "#include <lights_fragment_begin>",
          `${patchedBegin}\n/*fs-after:lights_fragment_begin*/`,
        );
      }
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface SpotBounceRSMOptions {
  size?: number;
  bounceIntensity?: number;
  bounceColor?: THREE.ColorRepresentation;
  bounceDistance?: number;
  distance?: number;
  decay?: number;
  addToScene?: boolean;
  hide?: readonly THREE.Object3D[];
}

export interface SpotBounceRSMHandle {
  readonly size: number;
  readonly fluxTarget: THREE.WebGLRenderTarget;
  readonly bounceTarget: THREE.WebGLRenderTarget;
  readonly bounceLight: THREE.PointLight;
  apply<T extends THREE.Material>(material: T): T;
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, spotLight: THREE.SpotLight): void;
  dispose(): void;
}

const RSM_DOWNSAMPLE_VERT = `out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const RSM_DOWNSAMPLE_FRAG = `uniform sampler2D tFlux;
uniform vec3 uSpotOrigin;
uniform vec3 uSpotDir;
uniform float uSpotRange;
in vec2 vUv;
out vec4 fragColor;
void main() {
  int slot = clamp(int(floor(vUv.x * 16.0)), 0, 15);
  float row = vUv.y;
  float ga = 2.399963229728653;
  float baseA = float(slot) * ga;
  vec3 fluxSum = vec3(0.0);
  float wSum = 0.0;
  for (int i = 0; i < 32; i++) {
    float r = sqrt((float(i) + 0.5) / 32.0) * 0.42;
    float a = baseA + float(i) * ga;
    vec2 center = vec2(0.5) + vec2(cos(baseA), sin(baseA)) * 0.22;
    vec2 uvTap = clamp(center + vec2(cos(a), sin(a)) * r, vec2(0.01), vec2(0.99));
    vec3 sampleRgb = clamp(texture(tFlux, uvTap).rgb, vec3(0.0), vec3(0.86));
    float lum = dot(sampleRgb, vec3(0.2126, 0.7152, 0.0722));
    fluxSum += sampleRgb;
    wSum += max(lum, 0.05);
  }
  vec3 avgFlux = fluxSum / 32.0;
  if (row < 0.5) {
    vec3 vplPos = uSpotOrigin + uSpotDir * (uSpotRange * (0.35 + 0.45 * (float(slot) / 15.0)));
    fragColor = vec4(vplPos, clamp(wSum / 32.0, 0.0, 4.0));
  } else {
    fragColor = vec4(avgFlux, max(uSpotRange * 0.5, 0.5));
  }
}`;

export function createSpotBounceRSM(opts: SpotBounceRSMOptions = {}): SpotBounceRSMHandle {
  const size = THREE.MathUtils.clamp(Math.round(opts.size ?? 128), 32, 512);
  const bounceIntensity = Math.max(0, Number.isFinite(opts.bounceIntensity) ? opts.bounceIntensity! : 0.42);
  const bounceTint = new THREE.Color(opts.bounceColor ?? 0xffffff);
  const fallbackDist = Math.max(0.2, Number.isFinite(opts.bounceDistance) ? opts.bounceDistance! : 2.5);

  const fluxTarget = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  fluxTarget.texture.name = "spot-rsm-flux";

  const bounceTarget = new THREE.WebGLRenderTarget(16, 2, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  bounceTarget.texture.name = "spot-rsm-bounce";

  const rsmCamera = new THREE.PerspectiveCamera(60, 1, 0.05, 40);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const spotOriginUniform = { value: new THREE.Vector3() };
  const spotDirUniform = { value: new THREE.Vector3(0, -1, 0) };
  const spotRangeUniform = { value: fallbackDist };
  const bounceGainUniform = { value: bounceIntensity };

  const downsampleMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tFlux: { value: fluxTarget.texture },
      uSpotOrigin: spotOriginUniform,
      uSpotDir: spotDirUniform,
      uSpotRange: spotRangeUniform,
    },
    vertexShader: RSM_DOWNSAMPLE_VERT,
    fragmentShader: RSM_DOWNSAMPLE_FRAG,
  });
  const downsampleScene = new THREE.Scene();
  const quadMesh = new THREE.Mesh(quadGeo, downsampleMat);
  quadMesh.frustumCulled = false;
  downsampleScene.add(quadMesh);

  const bounceLight = new THREE.PointLight(
    bounceTint.clone(),
    0,
    opts.distance ?? 14,
    opts.decay ?? 2,
  );
  bounceLight.name = "spot-bounce-rsm-light";
  bounceLight.castShadow = false;

  const hookDisposers: Array<() => void> = [];
  const spotPos = new THREE.Vector3();
  const spotTargetPos = new THREE.Vector3();
  const spotDir = new THREE.Vector3();
  const savedClearColor = new THREE.Color();
  const plainSurfaceCache: PlainSurfaceCache = {
    bySource: new WeakMap(),
    owned: new Set(),
  };
  let disposed = false;

  const apply = <T extends THREE.Material>(material: T): T => {
    if (disposed || hasMaterialHook(material, "spot-bounce-rsm")) return material;
    const h = addMaterialHook(material, {
      id: "spot-bounce-rsm",
      key: "spot-bounce-rsm",
      priority: 18,
      uniforms: {
        tSpotBounceRsm: { value: bounceTarget.texture },
        uSpotBounceIntensity: bounceGainUniform,
      },
      onBeforeCompile(shader) {
        let frag = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
uniform sampler2D tSpotBounceRsm;
uniform float uSpotBounceIntensity;
varying vec3 vSpotRsmWorldPos;`,
          )
          .replace(
            "#include <lights_fragment_end>",
            `#include <lights_fragment_end>
if ( uSpotBounceIntensity > 0.0001 ) {
  vec3 rsmAccum = vec3( 0.0 );
  vec3 rsmWn = normalize( transformNormalByInverseViewMatrix( geometryNormal, viewMatrix ) );
  for ( int i = 0; i < 4; i ++ ) {
    vec4 vplP = texelFetch( tSpotBounceRsm, ivec2( i * 4, 0 ), 0 );
    vec4 vplF = texelFetch( tSpotBounceRsm, ivec2( i * 4, 1 ), 0 );
    vec3 toVpl = vplP.xyz - vSpotRsmWorldPos;
    float d2 = max( dot( toVpl, toVpl ), 0.25 );
    vec3 dir = toVpl * inversesqrt( d2 );
    float ndl = max( dot( rsmWn, dir ), 0.0 );
    rsmAccum += vplF.rgb * ( ndl * vplP.w / ( 1.0 + d2 ) );
  }
  reflectedLight.indirectDiffuse += diffuseColor.rgb * rsmAccum * uSpotBounceIntensity;
}`,
          );
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vSpotRsmWorldPos;")
          .replace(
            "#include <project_vertex>",
            `#include <project_vertex>
vec4 stageRsmW = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  stageRsmW = batchingMatrix * stageRsmW;
#endif
#ifdef USE_INSTANCING
  stageRsmW = instanceMatrix * stageRsmW;
#endif
stageRsmW = modelMatrix * stageRsmW;
vSpotRsmWorldPos = stageRsmW.xyz;`,
          );
        shader.fragmentShader = frag;
      },
    });
    hookDisposers.push(() => h.dispose());
    return material;
  };

  const update = (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    spotLight: THREE.SpotLight,
  ) => {
    if (disposed) return;
    if (opts.addToScene !== false && bounceLight.parent !== scene) {
      scene.add(bounceLight);
    }

    spotLight.updateMatrixWorld(true);
    spotLight.target.updateMatrixWorld(true);
    spotLight.getWorldPosition(spotPos);
    spotLight.target.getWorldPosition(spotTargetPos);
    spotDir.subVectors(spotTargetPos, spotPos);
    const targetDist = spotDir.length();
    if (targetDist > 1e-5) spotDir.divideScalar(targetDist);
    else spotDir.set(0, -1, 0);

    const range =
      spotLight.distance > 0
        ? Math.min(spotLight.distance, Math.max(targetDist, fallbackDist))
        : Math.max(targetDist, fallbackDist);

    spotOriginUniform.value.copy(spotPos);
    spotDirUniform.value.copy(spotDir);
    spotRangeUniform.value = range;
    bounceGainUniform.value = spotLight.visible ? bounceIntensity : 0;

    rsmCamera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(spotLight.angle * 2), 5, 170);
    rsmCamera.near = Math.max(0.05, spotLight.shadow.camera.near || 0.1);
    rsmCamera.far = spotLight.distance > 0 ? Math.max(rsmCamera.near + 0.5, spotLight.distance) : 40;
    rsmCamera.position.copy(spotPos);
    rsmCamera.lookAt(spotTargetPos);
    rsmCamera.updateMatrixWorld(true);
    rsmCamera.updateProjectionMatrix();

    const prevTarget = typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
    const hasClearState =
      typeof renderer.getClearColor === "function" &&
      typeof renderer.getClearAlpha === "function" &&
      typeof renderer.setClearColor === "function";
    if (hasClearState) renderer.getClearColor(savedClearColor);
    const prevClearAlpha = hasClearState ? renderer.getClearAlpha() : 1;
    const prevBg = scene.background;
    const prevFog = scene.fog;
    const prevEnv = scene.environment;
    const prevBounceVis = bounceLight.visible;
    const hidden = (opts.hide ?? []).filter((o) => o.visible);
    let restorePlain = () => {};

    try {
      bounceLight.visible = false;
      for (const o of hidden) o.visible = false;
      scene.background = null;
      scene.fog = null;
      scene.environment = null;
      restorePlain = applyPlainSurfaces(scene, 1, plainSurfaceCache);

      if (typeof renderer.setRenderTarget === "function") {
        renderer.setRenderTarget(fluxTarget);
      }
      if (hasClearState) {
        renderer.setClearColor(0x000000, 0);
      }
      if (typeof renderer.clear === "function") {
        renderer.clear();
      }
      if (typeof renderer.render === "function") {
        withSharedShadows(renderer, () => {
          renderer.render(scene, rsmCamera);
        });
      }

      if (typeof renderer.setRenderTarget === "function") {
        renderer.setRenderTarget(bounceTarget);
      }
      if (typeof renderer.render === "function") {
        renderer.render(downsampleScene, quadCam);
      }
    } finally {
      restorePlain();
      scene.background = prevBg;
      scene.fog = prevFog;
      scene.environment = prevEnv;
      bounceLight.visible = prevBounceVis;
      for (const o of hidden) o.visible = true;
      if (hasClearState) {
        renderer.setClearColor(savedClearColor, prevClearAlpha);
      }
      if (typeof renderer.setRenderTarget === "function") {
        renderer.setRenderTarget(prevTarget);
      }
    }

    const bounceHitDist = Math.min(range, Math.max(0.35, targetDist * 0.85));
    bounceLight.position.copy(spotPos).addScaledVector(spotDir, bounceHitDist);
    bounceLight.color.copy(spotLight.color).multiply(bounceTint);
    bounceLight.intensity = spotLight.visible ? Math.max(0, spotLight.intensity) * bounceIntensity : 0;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    while (hookDisposers.length > 0) hookDisposers.pop()?.();
    for (const lambert of plainSurfaceCache.owned) {
      lambert.dispose();
    }
    plainSurfaceCache.owned.clear();
    bounceLight.removeFromParent();
    bounceLight.dispose();
    quadGeo.dispose();
    downsampleMat.dispose();
    fluxTarget.dispose();
    bounceTarget.dispose();
  };

  return {
    size,
    fluxTarget,
    bounceTarget,
    bounceLight,
    apply,
    update,
    dispose,
  };
}

export interface SkyFadeProbeOptions {
  turnDeg?: number;
  fadeStart?: number;
  far?: number;
  size?: number;
  sigma?: number;
}

export function bakeSkyFadeProbe(
  renderer: THREE.WebGLRenderer,
  skyEquirect: THREE.Texture,
  backdrop?: THREE.Object3D | null,
  opts: SkyFadeProbeOptions = {},
): EnvironmentHandle {
  if (skyEquirect instanceof THREE.DataTexture) {
    const img = skyEquirect.image as
      | { data?: unknown; width?: number; height?: number }
      | null
      | undefined;
    if (!img?.data || !(img.width && img.width > 0) || !(img.height && img.height > 0)) {
      throw new Error(
        "bakeSkyFadeProbe requires a live equirect texture with pixel data; pass { keepEquirect: true } to loadSky when using backdrop: 'none'",
      );
    }
  }
  const outdoors = new THREE.Scene();
  outdoors.background = skyEquirect;
  outdoors.backgroundRotation.y = THREE.MathUtils.degToRad(opts.turnDeg ?? 0);
  const fadeStart = Math.min(1, Math.max(0, opts.fadeStart ?? 0.3));
  let fadeTex: THREE.Texture | null = null;
  const clonedMaterials: THREE.Material[] = [];

  try {
    if (backdrop) {
      const reflected = backdrop.clone(true);
      fadeTex = createCanvasTexture(
        1,
        1,
        (c, w, h) => {
          const g = c.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, "#000000");
          g.addColorStop(fadeStart, "#ffffff");
          g.addColorStop(1, "#ffffff");
          c.fillStyle = g;
          c.fillRect(0, 0, w, h);
        },
        { pxPerM: 128 },
      );
      reflected.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.material) return;
        const cloneMat = (m: THREE.Material) => {
          const copy = m.clone();
          Object.assign(copy, { transparent: true, alphaMap: fadeTex });
          clonedMaterials.push(copy);
          return copy;
        };
        o.material = Array.isArray(o.material) ? o.material.map(cloneMat) : cloneMat(o.material);
      });
      reflected.position.set(0, 0, 0);
      outdoors.add(reflected);
    }

    return bakeSceneProbe(renderer, outdoors, {
      far: opts.far ?? 400,
      size: opts.size ?? 1024,
      sigma: opts.sigma ?? 0,
    });
  } finally {
    fadeTex?.dispose();
    for (const m of clonedMaterials) m.dispose();
  }
}

export type BakedLightmapFormat = "exr" | "hdr" | "png" | "ktx2";

export interface LoadBakedLightmapOptions {
  format?: "auto" | BakedLightmapFormat;
  flipY?: boolean;
  colorSpace?: THREE.ColorSpace;
  dataType?: typeof THREE.HalfFloatType | typeof THREE.FloatType;
  transcoderPath?: string;
  renderer?: THREE.WebGLRenderer;
  generateMipmaps?: boolean;
  intensity?: number;
}

export interface BakedLightmapHandle {
  texture: THREE.Texture;
  format: BakedLightmapFormat;
  intensity: number;
  dispose: () => void;
}

export interface AttachBakedLightmapOptions {
  intensity?: number;
  channel?: 0 | 1 | 2 | 3;
  ensureUv1FromUv?: boolean;
  iblDiffuseScale?: number;
  match?: (mesh: THREE.Mesh, material: THREE.Material) => boolean;
  cloneMaterials?: boolean;
}

export interface AttachBakedLightmapResult {
  meshesUpdated: number;
  materialsUpdated: number;
  uv1Synthesized: number;
  dispose: () => void;
}

function detectBakedLightmapFormat(
  url: string,
  requested: LoadBakedLightmapOptions["format"] = "auto",
): BakedLightmapFormat {
  if (requested && requested !== "auto") return requested;
  const clean = (url.split(/[?#]/)[0] ?? "").toLowerCase();
  if (clean.endsWith(".exr")) return "exr";
  if (clean.endsWith(".hdr")) return "hdr";
  if (clean.endsWith(".ktx2")) return "ktx2";
  return "png";
}

function resolveAmbientKtx2Loader(): KTX2Loader | null {
  const surface = getSurfaceTextureLoader();
  if (surface) return surface;
  return (globalThis as { __gohansKtx2Loader?: KTX2Loader | null }).__gohansKtx2Loader ?? null;
}

export async function loadBakedLightmap(
  url: string,
  opts: LoadBakedLightmapOptions = {},
): Promise<BakedLightmapHandle> {
  const format = detectBakedLightmapFormat(url, opts.format);
  const targetFlipY = opts.flipY ?? false;
  const dataType = opts.dataType ?? THREE.HalfFloatType;
  let texture: THREE.Texture;

  if (format === "exr") {
    const loader = new EXRLoader();
    loader.setDataType(dataType);
    texture = await loader.loadAsync(url);
    texture.flipY = !targetFlipY;
  } else if (format === "hdr") {
    const loader = new HDRLoader();
    loader.setDataType(dataType);
    texture = await loader.loadAsync(url);
    texture.flipY = targetFlipY;
  } else if (format === "ktx2") {
    let ownedLoader: KTX2Loader | null = null;
    try {
      const existing = resolveAmbientKtx2Loader();
      let activeLoader = existing;
      if (!activeLoader || opts.renderer || opts.transcoderPath) {
        if (opts.renderer) {
          ownedLoader = new KTX2Loader();
          ownedLoader.setTranscoderPath(opts.transcoderPath ?? "/__basis/");
          ownedLoader.detectSupport(opts.renderer);
          activeLoader = ownedLoader;
        }
      }
      if (!activeLoader) {
        throw new Error(
          `loadBakedLightmap("${url}"): KTX2Loader requires opts.renderer or setupLookdev()/setSurfaceTextureLoader()`,
        );
      }
      texture = await activeLoader.loadAsync(url);
      if (!(texture instanceof THREE.CompressedTexture)) {
        texture.flipY = targetFlipY;
      }
    } finally {
      ownedLoader?.dispose();
    }
  } else {
    texture = await loadTexture(url, {
      flipY: targetFlipY,
      srgb: opts.colorSpace === THREE.SRGBColorSpace,
      wrap: THREE.ClampToEdgeWrapping,
    });
    if (!texture.userData?.isImageBitmap) {
      texture.flipY = targetFlipY;
    }
  }

  texture.channel = 1;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = opts.colorSpace ?? THREE.NoColorSpace;
  texture.magFilter = THREE.LinearFilter;

  if (texture instanceof THREE.CompressedTexture) {
    texture.generateMipmaps = false;
    const hasMips = (texture.mipmaps?.length ?? 0) > 1 && opts.generateMipmaps !== false;
    texture.minFilter = hasMips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  } else if (texture.type === THREE.FloatType) {
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
  } else if (texture.type === THREE.HalfFloatType) {
    const hasFloatMipSupport =
      opts.generateMipmaps !== false &&
      Boolean(opts.renderer?.extensions?.has?.("EXT_color_buffer_float"));
    texture.generateMipmaps = hasFloatMipSupport;
    texture.minFilter = hasFloatMipSupport ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  } else {
    const useMips = opts.generateMipmaps ?? true;
    texture.generateMipmaps = useMips;
    texture.minFilter = useMips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  }
  texture.needsUpdate = true;

  const intensity =
    typeof opts.intensity === "number" && Number.isFinite(opts.intensity)
      ? Math.max(0, opts.intensity)
      : 1;

  let disposed = false;
  return {
    texture,
    format,
    intensity,
    dispose() {
      if (disposed) return;
      disposed = true;
      texture.dispose();
    },
  };
}

type LightmapCapableMaterial =
  | THREE.MeshStandardMaterial
  | THREE.MeshLambertMaterial
  | THREE.MeshPhongMaterial;

function isLightmapCapableMaterial(mat: THREE.Material): mat is LightmapCapableMaterial {
  return (
    mat instanceof THREE.MeshStandardMaterial ||
    mat instanceof THREE.MeshLambertMaterial ||
    mat instanceof THREE.MeshPhongMaterial
  );
}

export function attachBakedLightmap(
  root: THREE.Object3D,
  lightmap: BakedLightmapHandle | THREE.Texture,
  opts: AttachBakedLightmapOptions = {},
): AttachBakedLightmapResult {
  const isHandle = !(lightmap instanceof THREE.Texture);
  const texture = isHandle ? lightmap.texture : lightmap;
  const channel = opts.channel ?? 1;

  const intensity =
    typeof opts.intensity === "number" && Number.isFinite(opts.intensity)
      ? Math.max(0, opts.intensity)
      : isHandle
        ? lightmap.intensity
        : 1;
  const ensureUv1FromUv = opts.ensureUv1FromUv ?? true;
  const cloneMaterials = opts.cloneMaterials ?? false;
  const iblDiffuseScale =
    typeof opts.iblDiffuseScale === "number" && Number.isFinite(opts.iblDiffuseScale)
      ? Math.max(0, opts.iblDiffuseScale)
      : undefined;

  const matchedMeshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.material) return;
    const rawMats = Array.isArray(obj.material) ? obj.material : [obj.material];
    let hasMatchedMat = false;
    for (const rawMat of rawMats) {
      if (!rawMat) continue;
      if (opts.match && !opts.match(obj, rawMat)) continue;
      if (!isLightmapCapableMaterial(rawMat)) continue;
      if (hasMaterialHook(rawMat, "directional-lightmap")) {
        throw new Error(
          'attachBakedLightmap: material uses "directional-lightmap" (stacked dual-half slope format); scalar baked lightmaps use native lightMap without applyDirectionalLightMap',
        );
      }
      hasMatchedMat = true;
    }
    if (hasMatchedMat) matchedMeshes.push(obj);
  });

  texture.channel = channel;

  const clonedMap = new Map<THREE.Material, LightmapCapableMaterial>();
  const clonedOwned = new Set<LightmapCapableMaterial>();
  const replacedMeshes: Array<{ mesh: THREE.Mesh; prev: THREE.Material | THREE.Material[] }> = [];
  const updatedMaterials = new Set<LightmapCapableMaterial>();
  const nonClonedUndo = new Map<
    LightmapCapableMaterial,
    {
      lightMap: THREE.Texture | null;
      lightMapIntensity: number;
      hadIblHook: boolean;
      prevIblScale?: number;
      touchedIbl: boolean;
    }
  >();
  const checkedGeometries = new Set<THREE.BufferGeometry>();

  let meshesUpdated = 0;
  let uv1Synthesized = 0;

  const prepareTargetMaterial = (mat: THREE.Material): LightmapCapableMaterial | null => {
    if (!isLightmapCapableMaterial(mat)) return null;
    if (!cloneMaterials) return mat;
    const prev = clonedMap.get(mat);
    if (prev && isLightmapCapableMaterial(prev)) return prev;
    const copy = mat.clone();
    const nextUserData = { ...copy.userData };
    delete nextUserData.shared;
    delete nextUserData.cached;
    delete nextUserData.isPersistent;
    copy.userData = nextUserData;
    clonedMap.set(mat, copy);
    clonedOwned.add(copy);
    return copy;
  };

  for (const obj of matchedMeshes) {
    const rawMats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats = rawMats.map((rawMat) => {
      if (!rawMat) return rawMat;
      if (opts.match && !opts.match(obj, rawMat)) return rawMat;
      const target = prepareTargetMaterial(rawMat);
      if (!target) return rawMat;

      if (!cloneMaterials && !nonClonedUndo.has(target)) {
        const hadIblHook = hasMaterialHook(target, IBL_DIFFUSE_HOOK_ID);
        const prevIblUniform = hadIblHook
          ? (getMaterialHookUniforms(target).uIblDiffuse as { value: number } | undefined)
          : undefined;
        nonClonedUndo.set(target, {
          lightMap: target.lightMap,
          lightMapIntensity: target.lightMapIntensity,
          hadIblHook,
          prevIblScale: prevIblUniform?.value,
          touchedIbl:
            iblDiffuseScale !== undefined && target instanceof THREE.MeshStandardMaterial,
        });
      }

      if (!updatedMaterials.has(target)) {
        const prevLightMap = target.lightMap;
        target.lightMap = texture;
        target.lightMapIntensity = intensity;
        if ((prevLightMap == null) !== (texture == null) || prevLightMap !== texture) {
          target.needsUpdate = true;
        }
        if (iblDiffuseScale !== undefined && target instanceof THREE.MeshStandardMaterial) {
          applyIblDiffuseScale(target, iblDiffuseScale).value = iblDiffuseScale;
        }
        updatedMaterials.add(target);
      }
      return target;
    });

    if (cloneMaterials) {
      const prev = obj.material;
      const next = Array.isArray(prev) ? nextMats : nextMats[0]!;
      const changed = Array.isArray(prev)
        ? nextMats.some((m, i) => m !== prev[i])
        : next !== prev;
      if (changed) {
        replacedMeshes.push({ mesh: obj, prev });
        obj.material = next;
      }
    }

    const geom = obj.geometry;
    if (channel === 1 && ensureUv1FromUv && geom && !checkedGeometries.has(geom)) {
      checkedGeometries.add(geom);
      if (!geom.getAttribute("uv1")) {
        const uv0 = geom.getAttribute("uv");
        if (uv0) {
          geom.setAttribute("uv1", uv0);
          uv1Synthesized++;
        } else {
          console.warn(
            `attachBakedLightmap: mesh "${obj.name || "(unnamed)"}" lacks both uv1 and uv for lightMap sampling`,
          );
        }
      }
    }

    meshesUpdated++;
  }

  let disposed = false;
  return {
    meshesUpdated,
    materialsUpdated: updatedMaterials.size,
    uv1Synthesized,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const { mesh, prev } of replacedMeshes) {
        mesh.material = prev;
      }
      replacedMeshes.length = 0;
      for (const mat of clonedOwned) {
        removeMaterialHook(mat, IBL_DIFFUSE_HOOK_ID);
        mat.lightMap = null;
        mat.dispose();
      }
      clonedOwned.clear();
      clonedMap.clear();
      for (const [mat, prev] of nonClonedUndo.entries()) {
        const curMap = mat.lightMap;
        const hadMap = curMap != null;
        mat.lightMap = prev.lightMap;
        mat.lightMapIntensity = prev.lightMapIntensity;
        if (hadMap !== (prev.lightMap != null) || curMap !== prev.lightMap) {
          mat.needsUpdate = true;
        }
        if (prev.touchedIbl && mat instanceof THREE.MeshStandardMaterial) {
          if (!prev.hadIblHook && hasMaterialHook(mat, IBL_DIFFUSE_HOOK_ID)) {
            removeMaterialHook(mat, IBL_DIFFUSE_HOOK_ID);
            if (mat.userData?.iblDiffuse) delete mat.userData.iblDiffuse;
          } else if (prev.hadIblHook && prev.prevIblScale !== undefined) {
            applyIblDiffuseScale(mat, prev.prevIblScale).value = prev.prevIblScale;
          }
        }
      }
      nonClonedUndo.clear();
    },
  };
}
