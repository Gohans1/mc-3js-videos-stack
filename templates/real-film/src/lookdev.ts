import {
  applyHexTiling,
  DEFAULT_REAL_SANITIZE,
  loadModel,
  type LoadModelOptions,
  loadSurface,
  type MaterialSanitizeReport,
  sanitizeMaterials,
  type SanitizeMaterialsOptions,
  type SurfaceOptions,
} from "film-stage/assets";
import {
  bakeBounceLight,
  type BounceLight,
  type BounceLightOptions,
  capSkySun,
} from "film-stage/bounce";
import { createHighlight, createOutlineHighlight, pulseEnvelope } from "film-stage/highlight";
import {
  applyLightingRig,
  applySetLight,
  bakeBoxProbe,
  bakeSceneProbe,
  computeDirectionalShadowBias,
  computeUpstageRig,
  type ContrastRatio,
  createAreaLight,
  createEnvironment,
  createGoboTexture,
  createGodraysPass,
  createLightingRig,
  createLookdevBalls,
  createMotivatedPractical,
  createPhysicalSkyEnvironment,
  createSkyEnvironment,
  DEFAULT_LIGHTS,
  disposeGoboCache,
  ENVIRONMENT_PRESETS,
  type EnvironmentHandle,
  type EnvironmentOptions,
  type EnvironmentPreset,
  exposureToStops,
  getCachedGoboTexture,
  GOBO_PRESET_IDS,
  type GoboPresetId,
  KELVIN_CHIPS,
  KELVIN_PAIRS,
  type KelvinPair,
  type KelvinPairId,
  kelvinToHex,
  LIGHT_PRESET_IDS,
  LIGHT_PRESETS,
  type LightingRig,
  type LightingRigOptions,
  lightsAt,
  type LightsState,
  loadHDREnvironment,
  type LookdevBallsHandle,
  type LookdevBallsOptions,
  mixOklabHex,
  type MotivatedFixtureKind,
  type MotivatedPracticalOptions,
  type PhysicalSkyCloudOptions,
  type PhysicalSkyEnvironmentOptions,
  relativeKeyAngleDeg,
  softenSunShadow,
  stopsToExposure,
  type SubFrameSample,
  sunStateAt,
  type UpstagePattern,
  type Vec3,
  warmEdgeLight,
} from "film-stage/lights";
import { hasMaterialHook, removeMaterialHook } from "film-stage/material-hooks";
import {
  createParticleEmitter,
  createParticleField,
  EMITTER_PRESETS,
  type EmitterPresetName,
  PARTICLE_PRESETS,
  type ParticlePresetName,
} from "film-stage/particles";
import {
  type AgxLook,
  AgxPunchyEffect,
  createFilmRenderer,
  createPostPipeline,
  createScreenEffect,
  DEFAULT_OPTICAL_FINISH,
  FalseColorEffect,
  type FilmRendererOptions,
  LOOKDEV_PROFILE_IDS,
  LOOKDEV_PROFILES,
  type LookdevDebugMode,
  type LookdevProfileId,
  type OpticalFinishConfig,
  OpticalFinishEffect,
  type PostPipeline,
  type PostPipelineOptions,
  type ResolvedOpticalFinishConfig,
  resolveOpticalFinishConfig,
  resolvePostConfig,
  SCREEN_EFFECT_PRESET_IDS,
  SCREEN_EFFECT_PRESETS,
  type ToneMapName,
} from "film-stage/post";
import {
  applyBoxProjectedIBL,
  applyFoliageWind,
  applyHeightFog,
  applyPatchyAntiTiling,
  applyProceduralRelief,
  applyRealismDefaults,
  applyStochasticTiling,
  applySubsurfaceTranslucency,
  applySurfaceWeathering,
  applyUnderFurnitureAO,
  applyWaterAbsorption,
  applyWaterCaustics,
  type BoxProjectedIBLProbe,
  createShaderMaterial,
  type CreateShaderMaterialOptions,
  type FoliageWindMode,
  type FoliageWindOptions,
  GLSL_CHUNK_IDS,
  GLSL_CHUNKS,
  type GlslChunkId,
  type HeightFogOptions,
  type PatchyAntiTilingOptions,
  type ProceduralReliefMode,
  type ProceduralReliefOptions,
  type RealismDefaultsOptions,
  type RealismDefaultsResult,
  type ShaderTimeHandle,
  SSS_PRESET_IDS,
  SSS_PRESETS,
  type SssPreset,
  type SssPresetId,
  type StageShaderMaterial,
  type StochasticTilingOptions,
  type SubsurfaceTranslucencyOptions,
  type SurfaceWeatheringGrime,
  type SurfaceWeatheringOptions,
  type SurfaceWeatheringTopCoat,
  type SurfaceWeatheringWetBand,
  type UnderFurnitureOverhang,
  type WaterAbsorptionOptions,
  type WaterCausticsOptions,
} from "film-stage/shaders";
import {
  BACKDROP_PRESET_IDS,
  BACKDROP_PRESETS,
  createCelestialDisc,
  createCloudLayer,
  createPhysicalSkyDome,
  createSkyDome,
  createStarfield,
  createStudioBackdrop,
  createVolumetricCloudDome,
  PHYSICAL_SKY_PRESET_IDS,
  PHYSICAL_SKY_PRESETS,
  type PhysicalSkyDomeHandle,
  type PhysicalSkyDomeOptions,
  type PhysicalSkyPreset,
  type PhysicalSkyPresetId,
  type PhysicalSkySpec,
  type PhysicalSkyUniforms,
  SKY_PRESET_IDS,
  SKY_PRESETS,
  VOLUMETRIC_CLOUD_PRESET_IDS,
  VOLUMETRIC_CLOUD_PRESETS,
  type VolumetricCloudDomeHandle,
  type VolumetricCloudDomeOptions,
  type VolumetricCloudPreset,
  type VolumetricCloudPresetId,
  type VolumetricCloudQuality,
  type VolumetricCloudSpec,
  type VolumetricCloudUniforms,
} from "film-stage/sky";
import {
  ANALYTIC_WATER_PRESET_IDS,
  ANALYTIC_WATER_PRESETS,
  type AnalyticWaterHandle,
  type AnalyticWaterOptions,
  type AnalyticWaterPreset,
  type AnalyticWaterPresetName,
  type AnalyticWaterUniforms,
  createAnalyticWater,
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
  AgxPunchyEffect,
  ANALYTIC_WATER_PRESET_IDS,
  ANALYTIC_WATER_PRESETS,
  applyFoliageWind,
  applyHeightFog,
  applyHexTiling,
  applyLightingRig,
  applyPatchyAntiTiling,
  applyProceduralRelief,
  applyRealismDefaults,
  applySetLight,
  applyStochasticTiling,
  applySubsurfaceTranslucency,
  applySurfaceWeathering,
  applyUnderFurnitureAO,
  applyWaterAbsorption,
  applyWaterCaustics,
  BACKDROP_PRESET_IDS,
  BACKDROP_PRESETS,
  bakeBounceLight,
  bakeBoxProbe,
  bakeSceneProbe,
  capSkySun,
  computeDirectionalShadowBias,
  computeUpstageRig,
  createAnalyticWater,
  createAreaLight,
  createCausticsPlane,
  createCelestialDisc,
  createCloudLayer,
  createEnvironment,
  createFilmRenderer,
  createFlame,
  createGoboTexture,
  createGodraysPass,
  createHazeLayer,
  createHighlight,
  createLightingRig,
  createLookdevBalls,
  createMotivatedPractical,
  createOutlineHighlight,
  createParticleEmitter,
  createParticleField,
  createPhysicalMaterial,
  createPhysicalSkyDome,
  createPhysicalSkyEnvironment,
  createPostPipeline,
  createScreenEffect,
  createShaderMaterial,
  createSkyDome,
  createSkyEnvironment,
  createStarfield,
  createStudioBackdrop,
  createVolumetricBeam,
  createVolumetricCloudDome,
  createWaterSurface,
  createWetGround,
  createXRayMaterial,
  DEFAULT_LIGHTS,
  DEFAULT_OPTICAL_FINISH,
  DEFAULT_REAL_SANITIZE,
  disposeGoboCache,
  EMITTER_PRESETS,
  ENVIRONMENT_PRESETS,
  exposureToStops,
  FalseColorEffect,
  FLAME_PRESETS,
  getCachedGoboTexture,
  GLSL_CHUNK_IDS,
  GLSL_CHUNKS,
  GOBO_PRESET_IDS,
  KELVIN_CHIPS,
  KELVIN_PAIRS,
  kelvinToHex,
  LIGHT_PRESET_IDS,
  LIGHT_PRESETS,
  lightsAt,
  loadHDREnvironment,
  loadSurface,
  LOOKDEV_PROFILE_IDS,
  LOOKDEV_PROFILES,
  MATERIAL_PRESET_IDS,
  MATERIAL_PRESETS,
  mixOklabHex,
  OpticalFinishEffect,
  PARTICLE_PRESETS,
  PHYSICAL_SKY_PRESET_IDS,
  PHYSICAL_SKY_PRESETS,
  pulseEnvelope,
  relativeKeyAngleDeg,
  resolveOpticalFinishConfig,
  resolvePostConfig,
  sanitizeMaterials,
  SCREEN_EFFECT_PRESET_IDS,
  SCREEN_EFFECT_PRESETS,
  SKY_PRESET_IDS,
  SKY_PRESETS,
  SSS_PRESET_IDS,
  SSS_PRESETS,
  stopsToExposure,
  sunStateAt,
  VOLUMETRIC_CLOUD_PRESET_IDS,
  VOLUMETRIC_CLOUD_PRESETS,
  warmEdgeLight,
  WATER_PRESETS,
  XRAY_PRESETS,
};

export type {
  AgxLook,
  AnalyticWaterHandle,
  AnalyticWaterOptions,
  AnalyticWaterPreset,
  AnalyticWaterPresetName,
  AnalyticWaterUniforms,
  BounceLight,
  BounceLightOptions,
  ContrastRatio,
  CreateShaderMaterialOptions,
  EmitterPresetName,
  EnvironmentHandle,
  EnvironmentOptions,
  EnvironmentPreset,
  FilmRendererOptions,
  FlamePresetName,
  FoliageWindMode,
  FoliageWindOptions,
  GlslChunkId,
  GoboPresetId,
  HeightFogOptions,
  KelvinPair,
  KelvinPairId,
  LightingRig,
  LightingRigOptions,
  LightsState,
  LoadModelOptions,
  LookdevBallsHandle,
  LookdevBallsOptions,
  LookdevDebugMode,
  LookdevProfileId,
  MaterialSanitizeReport,
  MotivatedFixtureKind,
  MotivatedPracticalOptions,
  OpticalFinishConfig,
  ParticlePresetName,
  PatchyAntiTilingOptions,
  PhysicalSkyCloudOptions,
  PhysicalSkyDomeHandle,
  PhysicalSkyDomeOptions,
  PhysicalSkyEnvironmentOptions,
  PhysicalSkyPreset,
  PhysicalSkyPresetId,
  PhysicalSkySpec,
  PhysicalSkyUniforms,
  PostPipeline,
  PostPipelineOptions,
  ProceduralReliefMode,
  ProceduralReliefOptions,
  RealismDefaultsOptions,
  RealismDefaultsResult,
  ResolvedOpticalFinishConfig,
  SanitizeMaterialsOptions,
  ShaderTimeHandle,
  SssPreset,
  SssPresetId,
  StageShaderMaterial,
  StochasticTilingOptions,
  SubsurfaceTranslucencyOptions,
  SurfaceOptions,
  SurfaceWeatheringGrime,
  SurfaceWeatheringOptions,
  SurfaceWeatheringTopCoat,
  SurfaceWeatheringWetBand,
  ToneMapName,
  UnderFurnitureOverhang,
  UpstagePattern,
  Vec3,
  VolumetricCloudDomeHandle,
  VolumetricCloudDomeOptions,
  VolumetricCloudPreset,
  VolumetricCloudPresetId,
  VolumetricCloudQuality,
  VolumetricCloudSpec,
  VolumetricCloudUniforms,
  WaterAbsorptionOptions,
  WaterCausticsOptions,
  WaterPresetName,
  XRayPresetName,
};

export {
  createDayNightCycle,
  createSkyProbeCache,
  createStormLightning,
  type DayNightCycle,
  type DayNightCycleOptions,
  type DayNightPhase,
  type DayNightSample,
  type LightningStrikeEvent,
  type SkyProbeBakeFn,
  type SkyProbeCache,
  type SkyProbeCacheOptions,
  type StormLightningFrame,
  type StormLightningHandle,
  type StormLightningOptions,
} from "film-stage/day-night";
export {
  createDecalGeometry,
  createDecalPool,
  createImpactVfxBridge,
  type DecalGeometryOptions,
  type DecalKind,
  type DecalPoolHandle,
  type DecalPoolOptions,
  type DecalStampOptions,
  type ImpactEvent,
  type ImpactSurfaceKind,
  type ImpactVfxBridgeHandle,
  type ImpactVfxBridgeOptions,
  type ShatterHandle,
  shatterMesh,
  type ShatterMeshOptions,
  type ShatterShard,
} from "film-stage/decals";
export {
  blurPx,
  CinemaBokehEffect,
  type CinemaBokehOptions,
  type DofUpdate,
  makeDof,
} from "film-stage/dof";
export {
  ANIMATED_GOBO_PRESET_IDS,
  type AnimatedGoboHandle,
  type AnimatedGoboOptions,
  type AnimatedGoboPresetId,
  createAnimatedGobo,
  type GoboTextureOptions,
  iesToSpotMap,
  type IesSpotMapOptions,
  loadIesSpotMap,
  type LoadIesSpotMapOptions,
} from "film-stage/gobo";
export {
  ADJUSTMENTS,
  DitherEffect,
  finishStrength,
  type Grade,
  gradeLUT,
  hasGradeEffect,
  type LensDistortionOptions,
  LensEffect,
  makeAdjustments,
  makeLayerAdjustments,
} from "film-stage/grade";
export {
  createForest,
  createGrassField,
  createProceduralTree,
  createTreeImpostorAtlas,
  FOREST_TREE_PRESETS,
  type ForestHandle,
  type ForestOptions,
  type ForestTreePresetName,
  type GrassFieldHandle,
  type GrassFieldOptions,
  type GrassTrampler,
  type ProceduralTreeOptions,
  type TreeImpostorAtlasHandle,
  type TreeImpostorAtlasOptions,
} from "film-stage/grass";
export {
  type BoxProbeHandle,
  type BoxProbeOptions,
  type CinemaEnvironmentFormat,
  type CinemaEnvironmentOptions,
  detectEnvironmentFormat,
  loadCinemaEnvironment,
} from "film-stage/lights";
export {
  LOOK_IDS,
  type LookId,
  LOOKS,
  type LookSpec,
  resolveGrade,
  SPECTRAL_FILM_LOOK_IDS,
  type SpectralFilmLookId,
  spectralFilmLookWithLut,
  SPECTRAL_FILM_LUT_PATHS,
} from "film-stage/looks";
export {
  decodeLog2Shaper,
  DEFAULT_LOG2_MAX_EV,
  DEFAULT_LOG2_MIN_EV,
  encodeLog2Shaper,
  type LutShaperConfig,
  type LutShaperMode,
  readLUT,
  type ReadLutOptions,
  ShaperLutEffect,
  type ShaperLutEffectOptions,
} from "film-stage/lut";
export {
  addMaterialHook,
  getMaterialHookUniforms,
  getShadowLike,
  hasMaterialHook,
  keepOutOfDepthPasses,
  type KeepOutOfDepthPassesOptions,
  listMaterialHookIds,
  type MaterialHook,
  type MaterialHookCallback,
  type MaterialHookHandle,
  shadowLike,
  type ShadowLikeOptions,
  type ShadowLikeResult,
} from "film-stage/material-hooks";
export {
  createCurlNoiseTexture3D,
  createRainSheet,
  type CurlNoiseTexture3DOptions,
  type RainHeadlightInput,
  type RainRoofBoxInput,
  type RainSheetHandle,
  type RainSheetOptions,
} from "film-stage/particles";
export {
  type CalibratedMaterialOverrides,
  type CarPaintMaterialOptions,
  createCalibratedMaterial,
  createCarPaintMaterial,
  createMacroMaterial,
  getJerlovWaterData,
  getPhysicalMaterialData,
  JERLOV_WATER_TYPES,
  type JerlovWaterData,
  type JerlovWaterLookupOptions,
  type JerlovWaterModel,
  type JerlovWaterRange,
  type JerlovWaterType,
  listJerlovWaterTypes,
  listPhysicalMaterialNames,
  type MacroMaterialKind,
  type MacroMaterialOptions,
  type PhysicalMaterialData,
} from "film-stage/pbr-presets";
export {
  type AnamorphicStreakConfig,
  type CasSharpenConfig,
  type ContactShadowConfig,
  DEFAULT_ANAMORPHIC_STREAK,
  DEFAULT_CAS_SHARPEN,
  DEFAULT_CONTACT_SHADOW,
  DEFAULT_HEAT_HAZE,
  DEFAULT_LENS_FLARE,
  DEFAULT_NAN_SCRUB_MAX_RADIANCE,
  DEFAULT_PHYSICAL_HALATION,
  DEFAULT_RAIN_GLASS,
  DEFAULT_SKIN_SSS,
  DEFAULT_VOLUMETRIC_FOG,
  type HeatHazeConfig,
  type LensFlareConfig,
  type PhysicalHalationConfig,
  type RainGlassConfig,
  type ScreenEffectOptions,
  type ScreenEffectPreset,
  type ScreenEffectPresetId,
  type SkinSSSConfig,
  type VolumetricFogConfig,
} from "film-stage/post";
export {
  AGX_LOOK_PRESETS,
  type AgxCdlParams,
  AgxCdlToneMappingEffect,
  type AgxCdlToneMappingOptions,
  AnamorphicStreakEffect,
  type AnamorphicStreakOptions,
  ContactShadowEffect,
  type ContactShadowOptions,
  HeatHazeEffect,
  type HeatHazeOptions,
  LensFlareEffect,
  type LensFlareOptions,
  NanScrubEffect,
  type NanScrubOptions,
  PhysicalHalationEffect,
  type PhysicalHalationOptions,
  RainGlassEffect,
  type RainGlassOptions,
  SharpenEffect,
  type SharpenEffectOptions,
  SkinSSSPass,
  type SkinSSSPassOptions,
  VolumetricFogPass,
  type VolumetricFogPassOptions,
} from "film-stage/post-optics";
export {
  ALL_GLSL_CHUNK_IDS,
  type AnyGlslChunkId,
  applyBoxProjectedIBL,
  applyParallaxOcclusion,
  applyTriplanarSplat,
  type BoxProjectedIBLProbe,
  EXTENDED_GLSL_CHUNK_IDS,
  type ExtendedGlslChunkId,
  type FoliageWindHandle,
  type ParallaxOcclusionOptions,
  patchIridescence,
  type PatchIridescenceOptions,
  type SurfaceWeatheringEdgeWear,
  type SurfaceWeatheringPeelingPaint,
  type SurfaceWeatheringRainRipples,
  type SurfaceWeatheringSnow,
  type TriplanarSplatOptions,
  updateSurfaceWeatheringTime,
} from "film-stage/shaders";
export {
  type CascadedSunHandle,
  type CascadedSunOptions,
  configureShadowLight,
  createCascadedSun,
  disablePCSS,
  enablePCSS,
  installStablePCF,
  isPCSSEnabled,
  isStablePCFInstalled,
  type PCSSHandle,
  type PCSSOptions,
  type PCSSValidation,
  type ShadowCastingLight,
  type ShadowLightConfig,
  type ShadowLightHandle,
  snapShadowCamera,
  type StablePCFHandle,
  type StablePCFOptions,
  uninstallStablePCF,
  validatePCSSRenderer,
} from "film-stage/shadows";
export {
  type AnalyticWaterFlowMode,
  createInteriorWindowMaterial,
  createRainGlassMaterial,
  type InteriorWindowMaterialHandle,
  type InteriorWindowMaterialOptions,
  type RainGlassMaterialHandle,
  type RainGlassMaterialOptions,
} from "film-stage/surfaces";
export {
  CINEMA_TRANSITION_IDS,
  cinemaTransitions,
  type CinemaTransitionId,
  hasTransitionExtension,
  registerCinemaTransitions,
  registerTransitionExtension,
  unregisterTransitionExtension,
} from "film-stage/transition-extension";
export {
  type BuiltinTransitionId,
  makeTransitions,
  type ShotTransition,
  TRANSITION_CATEGORIES,
  TRANSITION_EASES,
  type TransitionCategory,
  type TransitionDef,
  type TransitionEase,
  transitionAt,
  transitionLength,
  transitionProgress,
  TRANSITIONS,
  viewTime,
} from "film-stage/transitions";
export {
  createVdbVolume,
  type VdbGridInfo,
  type VdbSequenceManifest,
  type VdbSource,
  type VdbVolumeHandle,
  type VdbVolumeOptions,
} from "film-stage/vdb";
export {
  createElectricalArc,
  createProceduralVfxTextures,
  createUnderwaterGodRays,
  createVolumetricExplosion,
  createVolumetricFire,
  DEPTH_FADE_GLSL,
  type ElectricalArcHandle,
  type ElectricalArcOptions,
  FLOWMAP_ADVECTION_GLSL,
  type ProceduralVfxTexturesHandle,
  type ProceduralVfxTexturesOptions,
  type UnderwaterGodRaysHandle,
  type UnderwaterGodRaysOptions,
  type VolumetricExplosionHandle,
  type VolumetricExplosionOptions,
  type VolumetricFireHandle,
  type VolumetricFireOptions,
} from "film-stage/volumetric-fx";
export {
  createFftOcean,
  type FftOceanHandle,
  type FftOceanOptions,
  type FftOceanQuality,
  JERLOV_WATER_PROFILES,
  type JerlovWaterProfile,
} from "film-stage/water-fft";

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
  renderer: THREE.WebGLRenderer;
  lightingRig: LightingRig;
  post: PostPipeline;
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
    post.setTime?.(t);
    const lightKeys = Array.isArray(editLights) ? editLights : editLights?.keys;
    if (!lightKeys?.length) {
      applyLightingRig(lightingRig, INACTIVE_RIG, 0, { setExposure: post.setExposure });
      post.setContactShadowSun?.(null);
      post.godrays?.update(INACTIVE_RIG.godrays);
      keepHdriAsTheOnlySkyLight(nonNegFinite(fallbackEditLight?.env, 1));
      return;
    }
    const lightsSample = lightsAt(editLights, t);
    applyLightingRig(lightingRig, lightsSample, t, { setExposure: post.setExposure });
    softenSunShadow(lightingRig, subFrame, SUN_DIAMETER_DEG);
    post.setContactShadowSun?.(lightsSample.key.enabled ? lightingRig.key : null);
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

  const environmentIntensity = nonNegFinite(
    opts.environmentIntensity,
    env ? 0.35 : 0.12,
  );
  let disposed = false;
  const iblDisposers: (() => void)[] = [];

  const detachBoxIbl = () => {
    while (iblDisposers.length > 0) iblDisposers.pop()?.();
  };

  const activate = (targetScene: THREE.Scene = scene) => {
    if (disposed) return;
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
    detachBoxIbl();
    if (bounce && bounce.grid.parent === targetScene) targetScene.remove(bounce.grid);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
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
