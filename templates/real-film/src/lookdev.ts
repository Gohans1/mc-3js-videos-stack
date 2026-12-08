import { createHighlight, createOutlineHighlight, pulseEnvelope } from "film-stage/highlight";
import {
  applyLightingRig,
  applySetLight,
  bakeSceneProbe,
  createAreaLight,
  createEnvironment,
  createGodraysPass,
  createLightingRig,
  createSkyEnvironment,
  DEFAULT_LIGHTS,
  ENVIRONMENT_PRESETS,
  type EnvironmentHandle,
  type EnvironmentOptions,
  type EnvironmentPreset,
  KELVIN_CHIPS,
  kelvinToHex,
  LIGHT_PRESET_IDS,
  LIGHT_PRESETS,
  type LightingRig,
  type LightingRigOptions,
  lightsAt,
  type LightsState,
  loadHDREnvironment,
  softenSunShadow,
  type SubFrameSample,
  type Vec3,
} from "film-stage/lights";
import {
  createParticleEmitter,
  createParticleField,
  EMITTER_PRESETS,
  type EmitterPresetName,
  PARTICLE_PRESETS,
  type ParticlePresetName,
} from "film-stage/particles";
import {
  createFilmRenderer,
  createPostPipeline,
  createScreenEffect,
  type FilmRendererOptions,
  LOOKDEV_PROFILE_IDS,
  LOOKDEV_PROFILES,
  type LookdevProfileId,
  type PostPipeline,
  type PostPipelineOptions,
  resolvePostConfig,
  SCREEN_EFFECT_PRESET_IDS,
  SCREEN_EFFECT_PRESETS,
  type ToneMapName,
} from "film-stage/post";
import {
  BACKDROP_PRESET_IDS,
  BACKDROP_PRESETS,
  createCelestialDisc,
  createCloudLayer,
  createSkyDome,
  createStarfield,
  createStudioBackdrop,
  SKY_PRESET_IDS,
  SKY_PRESETS,
} from "film-stage/sky";
import {
  createCausticsPlane,
  createFlame,
  createHazeLayer,
  createPhysicalMaterial,
  createVolumetricBeam,
  createWaterSurface,
  createWetGround,
  createXRayMaterial,
  FLAME_PRESETS,
  type FlamePresetName,
  MATERIAL_PRESET_IDS,
  MATERIAL_PRESETS,
  WATER_PRESETS,
  type WaterPresetName,
  XRAY_PRESETS,
  type XRayPresetName,
} from "film-stage/surfaces";
import * as THREE from "three";

export {
  applyLightingRig,
  applySetLight,
  BACKDROP_PRESET_IDS,
  BACKDROP_PRESETS,
  bakeSceneProbe,
  createAreaLight,
  createCausticsPlane,
  createCelestialDisc,
  createCloudLayer,
  createEnvironment,
  createFilmRenderer,
  createFlame,
  createGodraysPass,
  createHazeLayer,
  createHighlight,
  createLightingRig,
  createOutlineHighlight,
  createParticleEmitter,
  createParticleField,
  createPhysicalMaterial,
  createPostPipeline,
  createScreenEffect,
  createSkyDome,
  createSkyEnvironment,
  createStarfield,
  createStudioBackdrop,
  createVolumetricBeam,
  createWaterSurface,
  createWetGround,
  createXRayMaterial,
  DEFAULT_LIGHTS,
  EMITTER_PRESETS,
  ENVIRONMENT_PRESETS,
  FLAME_PRESETS,
  KELVIN_CHIPS,
  kelvinToHex,
  LIGHT_PRESET_IDS,
  LIGHT_PRESETS,
  lightsAt,
  loadHDREnvironment,
  LOOKDEV_PROFILE_IDS,
  LOOKDEV_PROFILES,
  MATERIAL_PRESET_IDS,
  MATERIAL_PRESETS,
  PARTICLE_PRESETS,
  pulseEnvelope,
  resolvePostConfig,
  SCREEN_EFFECT_PRESET_IDS,
  SCREEN_EFFECT_PRESETS,
  SKY_PRESET_IDS,
  SKY_PRESETS,
  WATER_PRESETS,
  XRAY_PRESETS,
};

export type {
  EmitterPresetName,
  EnvironmentHandle,
  EnvironmentOptions,
  EnvironmentPreset,
  FilmRendererOptions,
  FlamePresetName,
  LightingRig,
  LightingRigOptions,
  LightsState,
  LookdevProfileId,
  ParticlePresetName,
  PostPipeline,
  PostPipelineOptions,
  ToneMapName,
  Vec3,
  WaterPresetName,
  XRayPresetName,
};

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
  saturation?: number;
  godrays?: boolean;
  post?: Omit<PostPipelineOptions, "width" | "height" | "draft" | "godraysLight">;
}

export interface LookdevHandle {
  renderer: THREE.WebGLRenderer;
  lightingRig: LightingRig;
  post: PostPipeline;
  updateLighting: (
    editLights: Parameters<typeof lightsAt>[0],
    t: number,
    fallbackEditLight?: LookdevEditLightFallback | null,
    subFrame?: SubFrameSample,
  ) => void;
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
      profile: opts.profile ?? opts.post?.profile ?? "cinematic",
      ...(opts.toneMapping !== undefined ? { toneMapping: opts.toneMapping } : {}),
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
      applyLightingRig(lightingRig, INACTIVE_RIG);
      post.godrays?.update(INACTIVE_RIG.godrays);
      keepHdriAsTheOnlySkyLight(nonNegFinite(fallbackEditLight?.env, 1));
      return;
    }
    const lightsSample = lightsAt(editLights, t);
    applyLightingRig(lightingRig, lightsSample, t);
    softenSunShadow(lightingRig, subFrame, SUN_DIAMETER_DEG);
    post.godrays?.update(lightsSample.godrays, lightsSample.key.color);
    const hdriIntensityFromAmbientSlider = nonNegFinite(lightsSample.world.ambientIntensity, 1);
    keepHdriAsTheOnlySkyLight(hdriIntensityFromAmbientSlider);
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
    updateLighting,
    syncLook,
    dispose,
  };
}
