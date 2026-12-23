import { DEFAULT_REAL_SANITIZE, loadModel, type LoadModelOptions, loadSurface, type SurfaceOptions } from "film-stage/assets";
import { bakeBounceLight, type BounceLight, type BounceLightOptions } from "film-stage/bounce";
import { applyLightingRig, bakeSceneProbe, createEnvironment, createLightingRig, DEFAULT_LIGHTS, type EnvironmentHandle, type LightingRig, type LightingRigOptions, lightsAt, type LightsState, softenSunShadow, type SubFrameSample, type Vec3 } from "film-stage/lights";
import { type AgxLook, createFilmRenderer, createPostPipeline, type FilmRendererOptions, type LookdevProfileId, type PostPipeline, type PostPipelineOptions, type ToneMapName } from "film-stage/post";
import { applyRealismDefaults, type RealismDefaultsOptions } from "film-stage/shaders";
import * as THREE from "three";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

export { applyHexTiling } from "film-stage/assets";
export { bakeSceneProbe } from "film-stage/lights";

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
    if (!sanitize) cloneMeshMaterials(model);
    applyRealismDefaults(model, realism === true ? undefined : realism);
  }
  return model;
}

export function loadRealSurface(
  folder: string,
  opts: SurfaceOptions = {},
): Promise<THREE.MeshStandardMaterial> {
  return loadSurface(folder, {
    breakTiling: opts.displacementScale ? false : true,
    ...opts,
  });
}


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
  post?: Omit<PostPipelineOptions, "width" | "height" | "draft" | "godraysLight">;
}

export interface IndoorGIOptions extends BounceLightOptions {
  reflection?: Vec3 | "room" | false;
  probeSize?: number;
  environmentIntensity?: number;
  skipBounce?: boolean;
}

export interface IndoorGIHandle {
  bounce: BounceLight | null;
  env: EnvironmentHandle | null;
  environmentIntensity: number;
  activate: (targetScene?: THREE.Scene) => void;
  deactivate: (targetScene?: THREE.Scene) => void;
  dispose: () => void;
}

export interface LookdevHandle {
  renderer: THREE.WebGLRenderer;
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

export function setupLookdev(opts: SetupLookdevOptions): LookdevHandle {
  const { canvas, width, height, scene, camera, draft = false } = opts;

  const rollback: (() => void)[] = [];
  let renderer: THREE.WebGLRenderer;
  let lightingRig: LightingRig;
  let post: PostPipeline;

  try {
    renderer = createFilmRenderer(canvas, width, height, opts.renderer);
    rollback.push(() => renderer.dispose());

    lightingRig = createLightingRig(scene, opts.lighting);
    rollback.push(() => lightingRig.dispose());

    post = createPostPipeline(renderer, scene, camera, {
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

  const keepHdriAsTheOnlySkyLight = (hdriIntensity: number) => {
    lightingRig.hemisphere.intensity = 0;
    lightingRig.ambient.intensity = 0;
    scene.environmentIntensity = hdriIntensity;
  };

  const updateLighting: LookdevHandle["updateLighting"] = (
    editLights,
    t,
    fallbackEditLight,
    subFrame,
  ) => {
    if (disposed) return;
    const lightKeys = Array.isArray(editLights) ? editLights : editLights?.keys;
    if (!lightKeys?.length) {
      applyLightingRig(lightingRig, INACTIVE_RIG, 0, { setExposure: post.setExposure });
      post.godrays?.update(INACTIVE_RIG.godrays);
      keepHdriAsTheOnlySkyLight(nonNegFinite(fallbackEditLight?.env, 1));
      return;
    }
    const lightsSample = lightsAt(editLights, t);
    applyLightingRig(lightingRig, lightsSample, t, { setExposure: post.setExposure });
    softenSunShadow(lightingRig, subFrame, SUN_DIAMETER_DEG);
    post.godrays?.update(lightsSample.godrays, lightsSample.key.color);
    const hdriIntensity =
      lightsSample.world.environmentIntensity !== undefined
        ? nonNegFinite(lightsSample.world.environmentIntensity, 1)
        : nonNegFinite(lightsSample.world.ambientIntensity, 1);
    keepHdriAsTheOnlySkyLight(hdriIntensity);
  };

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
    renderer.dispose();
  };

  return {
    renderer,
    lightingRig,
    post,
    ktx2Loader: null,
    updateLighting,
    trackShadowTarget,
    syncLook,
    dispose,
  };
}

export function setupIndoorGI(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  opts: IndoorGIOptions,
): IndoorGIHandle {
  const bounce = opts.skipBounce
    ? null
    : bakeBounceLight(renderer, scene, {
        ...opts,
        inset: opts.inset ?? 0.25,
        spacing: opts.spacing ?? 2.0,
        bounces: opts.bounces ?? 1,
        cubemapSize: opts.cubemapSize ?? 8,
        far: opts.far ?? 16,
      });

  let env: EnvironmentHandle | null = null;
  if (opts.reflection === "room") {
    env = createEnvironment(renderer, { preset: "room" });
  } else if (opts.reflection !== false) {
    const prevEnv = scene.environment;
    const hidden = (opts.hide ?? []).filter((o) => o.visible);
    try {
      scene.environment = null;
      for (const o of hidden) o.visible = false;
      env = bakeSceneProbe(renderer, scene, {
        position: Array.isArray(opts.reflection) ? opts.reflection : opts.center,
        near: 0.1,
        far: opts.far ?? 30,
        size: opts.probeSize ?? 128,
      });
    } finally {
      for (const o of hidden) o.visible = true;
      scene.environment = prevEnv;
    }
  }

  const environmentIntensity = nonNegFinite(
    opts.environmentIntensity,
    env ? 0.35 : 0.12,
  );
  let disposed = false;

  const activate = (targetScene: THREE.Scene = scene) => {
    if (disposed) return;
    if (bounce && bounce.grid.parent !== targetScene) targetScene.add(bounce.grid);
    if (env) targetScene.environment = env.texture;
    targetScene.environmentIntensity = environmentIntensity;
  };

  const deactivate = (targetScene: THREE.Scene = scene) => {
    if (disposed) return;
    if (bounce && bounce.grid.parent === targetScene) targetScene.remove(bounce.grid);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    bounce?.dispose();
    env?.dispose();
  };

  return {
    bounce,
    env,
    environmentIntensity,
    activate,
    deactivate,
    dispose,
  };
}
