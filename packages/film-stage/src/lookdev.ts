import * as THREE from "three/webgpu";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import {
  clearModelTextureLoader,
  clearSurfaceTextureLoader,
  DEFAULT_REAL_SANITIZE,
  loadModel,
  type LoadModelOptions,
  loadSurface,
  setModelTextureLoader,
  setSurfaceTextureLoader,
  type SurfaceOptions,
} from "./assets";
import { bakeBounceLight, type BounceLight, type BounceLightOptions } from "./bounce";
import {
  applyLightingRig,
  bakeBoxProbe,
  createEnvironment,
  createLightingRig,
  DEFAULT_LIGHTS,
  ENVIRONMENT_PRESETS,
  type EnvironmentHandle,
  type EnvironmentPreset,
  isShadowPractical,
  type LightingRig,
  type LightingRigOptions,
  lightsAt,
  type LightsState,
  softenSunShadow,
  type SubFrameSample,
  type Vec3,
} from "./lights";
import { hasMaterialHook, removeMaterialHook } from "./material-hooks";
import {
  EMITTER_PRESETS,
  type EmitterPresetName,
  PARTICLE_PRESETS,
  type ParticlePresetName,
} from "./particles";
import {
  type AgxLook,
  createPostPipeline,
  type LookdevProfileId,
  type PostPipeline,
  type PostPipelineOptions,
  type ToneMapName,
} from "./post";
import { disposeProceduralNoiseField } from "./procedural-pbr";
import { createFilmRenderer, type FilmRenderer, type FilmRendererOptions } from "./renderer";
import {
  applyBoxProjectedIBL,
  applyRealismDefaults,
  type BoxProjectedIBLProbe,
  type RealismDefaultsOptions,
} from "./shaders";
import { installStablePCF, isStablePCFInstalled, type StablePCFOptions } from "./shadows";
import {
  FLAME_PRESETS,
  type FlamePresetName,
  WATER_PRESETS,
  type WaterPresetName,
  XRAY_PRESETS,
  type XRayPresetName,
} from "./surfaces";

export * from "./assets";
export * from "./birds";
export * from "./bounce";
export * from "./canvas";
export * from "./coastal-fx";
export * from "./contact";
export * from "./day-night";
export * from "./decals";
export * from "./dof";
export * from "./forest";
export * from "./gobo";
export * from "./grade";
export * from "./grass";
export * from "./highlight";
export * from "./lighting-craft";
export * from "./lights";
export * from "./looks";
export * from "./lut";
export * from "./material-hooks";
export * from "./nature";
export * from "./particles";
export * from "./pbr-presets";
export * from "./post";
export * from "./procedural-pbr";
export * from "./set-kit";
export * from "./shaders";
export * from "./shadows";
export * from "./sky";
export * from "./surfaces";
export * from "./transition-extension";
export * from "./transitions";
export * from "./vdb";
export * from "./volumetric-fx";
export * from "./warm-up";
export * from "./water-fft";
export type { JerlovWaterType } from "./pbr-presets";
export type { Vec3Like } from "./lights";

export interface LoadRealModelOptions extends LoadModelOptions {
  realism?: boolean | RealismDefaultsOptions;
}

function cloneMeshMaterials(root: THREE.Object3D): void {
  const cloned = new Map<THREE.Material, THREE.Material>();
  const cloneOne = (mat: THREE.Material): THREE.Material => {
    const prev = cloned.get(mat);
    if (prev) return prev;
    const copy = mat.clone();
    cloned.set(mat, copy);
    return copy;
  };
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material)) obj.material = obj.material.map(cloneOne);
    else if (obj.material) obj.material = cloneOne(obj.material);
  });
}

export async function loadRealModel(
  url: string,
  name: string,
  opts: LoadRealModelOptions = {},
): Promise<THREE.Object3D> {
  const { realism = true, ...modelOpts } = opts;
  const sanitize = modelOpts.sanitize ?? DEFAULT_REAL_SANITIZE;
  const model = await loadModel(url, name, {
    ...modelOpts,
    sanitize,
  });
  if (realism !== false) {
    cloneMeshMaterials(model);
    const realismOpts: RealismDefaultsOptions =
      realism === true ? { specularAA: true } : { specularAA: true, ...realism };
    applyRealismDefaults(model, realismOpts);
  }
  return model;
}

export function loadRealSurface(
  folder: string,
  opts: SurfaceOptions = {},
): Promise<THREE.MeshStandardMaterial> {
  return loadSurface(folder, {
    ...opts,
    breakTiling: opts.breakTiling ?? false,
  });
}

export const ENVIRONMENT_PRESET_IDS: readonly EnvironmentPreset[] = [
  ...(Object.keys(ENVIRONMENT_PRESETS) as EnvironmentPreset[]),
  "room",
];
export const WATER_PRESET_IDS: readonly WaterPresetName[] = Object.keys(
  WATER_PRESETS,
) as WaterPresetName[];
export const XRAY_PRESET_IDS: readonly XRayPresetName[] = Object.keys(
  XRAY_PRESETS,
) as XRayPresetName[];
export const FLAME_PRESET_IDS: readonly FlamePresetName[] = Object.keys(
  FLAME_PRESETS,
) as FlamePresetName[];
export const PARTICLE_PRESET_IDS: readonly ParticlePresetName[] = Object.keys(
  PARTICLE_PRESETS,
) as ParticlePresetName[];
export const EMITTER_PRESET_IDS: readonly EmitterPresetName[] = Object.keys(
  EMITTER_PRESETS,
) as EmitterPresetName[];

export interface LookdevEditLightFallback {
  env?: number;
}

export interface LookdevEditLook {
  saturation?: number;
}

export interface SetupLookdevOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  scene: THREE.Scene;
  camera: THREE.Camera;
  draft?: boolean;
  renderer?: FilmRendererOptions;
  lighting?: LightingRigOptions;
  profile?: LookdevProfileId;
  toneMapping?: ToneMapName;
  agxLook?: AgxLook;
  saturation?: number;
  godrays?: boolean;
  stablePCF?: boolean | StablePCFOptions;
  contactShadowSun?: "key" | "auto" | THREE.Light | readonly [number, number, number] | false;
  ktx2TranscoderPath?: string | false;
  post?: Omit<PostPipelineOptions, "width" | "height" | "draft" | "godraysLight">;
}

export interface IndoorGIOptions extends BounceLightOptions {
  reflection?: Vec3 | "room" | false;
  probeSize?: number;
  environmentIntensity?: number;
  skipBounce?: boolean;
  boxProjected?: boolean;
}

export interface IndoorGIHandle {
  bounce: BounceLight | null;
  env: EnvironmentHandle | null;
  boxBounds: BoxProjectedIBLProbe | null;
  environmentIntensity: number;
  activate: (targetScene?: THREE.Scene) => void;
  deactivate: (targetScene?: THREE.Scene) => void;
  dispose: () => void;
}

export interface LookdevHandle {
  renderer: FilmRenderer;
  lightingRig: LightingRig;
  post: PostPipeline;
  ktx2Loader: KTX2Loader | null;
  updateLighting: (
    editLights: Parameters<typeof lightsAt>[0],
    t: number,
    fallbackEditLight?: LookdevEditLightFallback | null,
    subFrame?: SubFrameSample,
  ) => void;
  trackShadowTarget: (target: THREE.Vector3 | Vec3) => void;
  syncLook: (editLook?: LookdevEditLook | null) => void;
  dispose: () => void;
}

const INACTIVE_RIG: LightsState = {
  ...DEFAULT_LIGHTS,
  key: { ...DEFAULT_LIGHTS.key, enabled: false },
  fill: { ...DEFAULT_LIGHTS.fill, enabled: false },
  rim: { ...DEFAULT_LIGHTS.rim, enabled: false },
  world: { ...DEFAULT_LIGHTS.world, ambientIntensity: 0, background: null },
  fog: { ...DEFAULT_LIGHTS.fog, mode: "none" },
  practicals: [],
  godrays: { ...DEFAULT_LIGHTS.godrays, enabled: false },
};

const SUN_DIAMETER_DEG = 0.53;

const nonNegFinite = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : fallback;

const activeLookdevKtx2Loaders: KTX2Loader[] = [];
const indoorGiOwnedScenes = new WeakSet<THREE.Scene>();

export interface LookdevLightingUpdaterDeps {
  scene: THREE.Scene;
  lightingRig: LightingRig;
  post?: Pick<PostPipeline, "setTime" | "setExposure" | "setContactShadowSun" | "godrays">;
  contactShadowSun?: SetupLookdevOptions["contactShadowSun"];
  isDisposed?: () => boolean;
}

export function createLookdevLightingUpdater(
  deps: LookdevLightingUpdaterDeps,
): LookdevHandle["updateLighting"] {
  const { scene, lightingRig, post, contactShadowSun, isDisposed } = deps;

  const keepHdriAsTheOnlySkyLight = (hdriIntensity: number | undefined) => {
    if (scene.environment != null) {
      lightingRig.hemisphere.intensity = 0;
    }
    lightingRig.ambient.intensity = 0;
    if (hdriIntensity !== undefined && !indoorGiOwnedScenes.has(scene)) {
      scene.environmentIntensity = hdriIntensity;
    }
  };

  const resolveContactShadowSun = (
    sample: LightsState | null,
  ): THREE.Light | readonly [number, number, number] | null => {
    const mode = contactShadowSun ?? "key";
    if (mode === false) return null;
    if (Array.isArray(mode)) return mode as readonly [number, number, number];
    if (typeof mode === "object" && mode !== null && (mode as THREE.Light).isLight) {
      return mode as THREE.Light;
    }
    if (sample?.key.enabled) return lightingRig.key;
    if (mode === "auto") {
      for (const handle of lightingRig.practicals.values()) {
        if (isShadowPractical(handle) && handle.light.castShadow && handle.light.intensity > 1e-4) {
          return handle.light;
        }
      }
    }
    return null;
  };

  return (editLights, t, fallbackEditLight, subFrame) => {
    if (isDisposed?.()) return;
    post?.setTime?.(t);
    const preserveEnvironmentIntensity = indoorGiOwnedScenes.has(scene);
    const applyOpts = {
      ...(post?.setExposure ? { setExposure: post.setExposure } : {}),
      preserveEnvironmentIntensity,
    };
    const lightKeys = Array.isArray(editLights) ? editLights : editLights?.keys;
    if (!lightKeys?.length) {
      applyLightingRig(lightingRig, INACTIVE_RIG, 0, applyOpts);
      post?.setContactShadowSun?.(resolveContactShadowSun(null));
      post?.godrays?.update(INACTIVE_RIG.godrays);
      keepHdriAsTheOnlySkyLight(
        fallbackEditLight?.env !== undefined ? nonNegFinite(fallbackEditLight.env, 1) : undefined,
      );
      return;
    }
    const lightsSample = lightsAt(editLights, t);
    applyLightingRig(lightingRig, lightsSample, t, applyOpts);
    softenSunShadow(lightingRig, subFrame, SUN_DIAMETER_DEG);
    post?.setContactShadowSun?.(resolveContactShadowSun(lightsSample));
    post?.godrays?.update(lightsSample.godrays, lightsSample.key.color);
    const hdriIntensity =
      lightsSample.world.environmentIntensity !== undefined
        ? nonNegFinite(lightsSample.world.environmentIntensity, 1)
        : undefined;
    keepHdriAsTheOnlySkyLight(hdriIntensity);
  };
}

export function attachLookdevKtx2(
  renderer: FilmRenderer,
  transcoderPath: string | false | undefined = "/__basis/",
): { loader: KTX2Loader; dispose: () => void } | null {
  if (transcoderPath === false || typeof Worker === "undefined") return null;
  let loader: KTX2Loader | null = null;
  const dispose = () => {
    if (!loader) return;
    const current = loader;
    loader = null;
    const idx = activeLookdevKtx2Loaders.lastIndexOf(current);
    if (idx !== -1) activeLookdevKtx2Loaders.splice(idx, 1);
    const next = activeLookdevKtx2Loaders.at(-1) ?? null;
    const g = globalThis as { __gohansKtx2Loader?: KTX2Loader | null };
    if (g.__gohansKtx2Loader === current) {
      if (next) g.__gohansKtx2Loader = next;
      else delete g.__gohansKtx2Loader;
    }
    clearModelTextureLoader(current, next);
    clearSurfaceTextureLoader(current, next);
    try {
      current.dispose();
    } catch {}
  };
  try {
    const created = new KTX2Loader().setTranscoderPath(transcoderPath ?? "/__basis/");
    created.detectSupport(renderer);
    loader = created;
    activeLookdevKtx2Loaders.push(created);
    setModelTextureLoader(created);
    setSurfaceTextureLoader(created);
    (globalThis as { __gohansKtx2Loader?: KTX2Loader | null }).__gohansKtx2Loader = created;
    return { loader: created, dispose };
  } catch {
    dispose();
    return null;
  }
}

export async function setupLookdev(opts: SetupLookdevOptions): Promise<LookdevHandle> {
  const { canvas, width, height, scene, camera, draft = false } = opts;

  const rollback: (() => void)[] = [];
  let renderer: FilmRenderer;
  let lightingRig: LightingRig;
  let post: PostPipeline;
  let ktx2Loader: KTX2Loader | null = null;
  let disposeKtx2 = () => {};

  try {
    if (opts.stablePCF && typeof opts.stablePCF === "object") {
      installStablePCF(opts.stablePCF);
    } else if (opts.stablePCF !== false && !isStablePCFInstalled()) {
      installStablePCF();
    }

    renderer = await createFilmRenderer(canvas, width, height, opts.renderer);
    rollback.push(() => void renderer.dispose());

    const ktx2Binding = attachLookdevKtx2(renderer, opts.ktx2TranscoderPath);
    if (ktx2Binding) {
      ktx2Loader = ktx2Binding.loader;
      disposeKtx2 = () => {
        ktx2Loader = null;
        ktx2Binding.dispose();
      };
      rollback.push(disposeKtx2);
    }

    lightingRig = createLightingRig(scene, opts.lighting);
    rollback.push(() => lightingRig.dispose());

    post = await createPostPipeline(renderer, scene, camera, {
      width,
      height,
      draft,
      ...opts.post,
      profile: opts.profile ?? opts.post?.profile ?? "photoreal",
      ...(opts.toneMapping !== undefined ? { toneMapping: opts.toneMapping } : {}),
      ...(opts.agxLook !== undefined ? { agxLook: opts.agxLook } : {}),
      ...(opts.saturation !== undefined ? { saturation: opts.saturation } : {}),
      godraysLight: opts.godrays === false ? null : lightingRig.key,
    });
  } catch (error) {
    while (rollback.length > 0) rollback.pop()?.();
    throw error;
  }

  let disposed = false;

  const updateLighting = createLookdevLightingUpdater({
    scene,
    lightingRig,
    post,
    contactShadowSun: opts.contactShadowSun,
    isDisposed: () => disposed,
  });

  const shadowShift = new THREE.Vector3();
  const trackShadowTarget: LookdevHandle["trackShadowTarget"] = (target) => {
    if (disposed) return;
    const tx = target instanceof THREE.Vector3 ? target.x : target[0];
    const tz = target instanceof THREE.Vector3 ? target.z : target[2];
    shadowShift.set(
      tx - lightingRig.key.target.position.x,
      0,
      tz - lightingRig.key.target.position.z,
    );
    lightingRig.key.position.add(shadowShift);
    lightingRig.key.target.position.add(shadowShift);
    lightingRig.key.target.updateMatrixWorld();
    lightingRig.key.updateMatrixWorld();
  };

  const syncLook: LookdevHandle["syncLook"] = (editLook) => {
    if (disposed) return;
    post.tone.saturation =
      typeof editLook?.saturation === "number" && Number.isFinite(editLook.saturation)
        ? editLook.saturation
        : post.config.saturation;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    post.dispose();
    lightingRig.dispose();
    disposeKtx2();
    disposeProceduralNoiseField(renderer);
    void renderer.dispose();
  };

  return {
    renderer,
    lightingRig,
    post,
    ktx2Loader,
    updateLighting,
    trackShadowTarget,
    syncLook,
    dispose,
  };
}

export function setupIndoorGI(
  renderer: FilmRenderer,
  scene: THREE.Scene,
  opts: IndoorGIOptions,
): IndoorGIHandle {
  const bounce = opts.skipBounce
    ? null
    : bakeBounceLight(renderer, scene, {
        ...opts,
        inset: opts.inset ?? 0,
        plainSurfaces: opts.plainSurfaces ?? true,
        spacing: opts.spacing ?? 2.0,
        bounces: opts.bounces ?? 1,
        cubemapSize: opts.cubemapSize ?? 8,
        far: opts.far ?? 16,
      });

  let env: EnvironmentHandle | null = null;
  let boxBounds: BoxProjectedIBLProbe | null = null;
  try {
    if (opts.reflection === "room") {
      env = createEnvironment(renderer, { preset: "room" });
    } else if (opts.reflection !== false) {
      const prevEnv = scene.environment;
      const hidden = (opts.hide ?? []).filter((o) => o.visible);
      try {
        scene.environment = null;
        for (const o of hidden) o.visible = false;
        const boxProbe = bakeBoxProbe(renderer, scene, {
          center: opts.center,
          size: opts.size,
          probePos: Array.isArray(opts.reflection) ? opts.reflection : opts.center,
          near: 0.1,
          far: opts.far ?? 30,
          resolution: opts.probeSize ?? 128,
        });
        env = boxProbe;
        boxBounds = {
          boxMin: boxProbe.boxMin,
          boxMax: boxProbe.boxMax,
          probePos: boxProbe.probePos,
        };
      } finally {
        for (const o of hidden) o.visible = true;
        scene.environment = prevEnv;
      }
    }
  } catch (error) {
    bounce?.dispose();
    throw error;
  }

  const environmentIntensity = nonNegFinite(opts.environmentIntensity, env ? 0.35 : 0.12);
  let disposed = false;
  const iblDisposers: (() => void)[] = [];
  const activatedScenes = new Set<THREE.Scene>();

  const detachBoxIbl = () => {
    while (iblDisposers.length > 0) iblDisposers.pop()?.();
  };

  const activate = (targetScene: THREE.Scene = scene) => {
    if (disposed) return;
    indoorGiOwnedScenes.add(targetScene);
    activatedScenes.add(targetScene);
    if (bounce && bounce.grid.parent !== targetScene) targetScene.add(bounce.grid);
    if (env) targetScene.environment = env.texture;
    targetScene.environmentIntensity = environmentIntensity;
    if (opts.boxProjected && boxBounds) {
      detachBoxIbl();
      const seen = new Set<THREE.MeshStandardMaterial>();
      targetScene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (
            mat instanceof THREE.MeshStandardMaterial &&
            !seen.has(mat) &&
            !hasMaterialHook(mat, "box-projected-ibl")
          ) {
            seen.add(mat);
            applyBoxProjectedIBL(mat, boxBounds);
            iblDisposers.push(() => {
              removeMaterialHook(mat, "box-projected-ibl");
            });
          }
        }
      });
    }
  };

  const deactivate = (targetScene: THREE.Scene = scene) => {
    if (disposed) return;
    indoorGiOwnedScenes.delete(targetScene);
    activatedScenes.delete(targetScene);
    detachBoxIbl();
    if (bounce && bounce.grid.parent === targetScene) targetScene.remove(bounce.grid);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const s of activatedScenes) indoorGiOwnedScenes.delete(s);
    activatedScenes.clear();
    detachBoxIbl();
    bounce?.dispose();
    env?.dispose();
  };

  return {
    bounce,
    env,
    boxBounds,
    environmentIntensity,
    activate,
    deactivate,
    dispose,
  };
}
