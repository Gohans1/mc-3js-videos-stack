import * as THREE from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import {
  applyHexTiling,
  capTextures,
  clearAssetCaches,
  clearModelTextureLoader,
  clearSurfaceTextureLoader,
  DEFAULT_REAL_SANITIZE,
  type Equirect,
  getModelTextureLoader,
  getSurfaceTextureLoader,
  type HdriSun,
  hdriSun,
  keyOffSun,
  loadModel,
  type LoadModelOptions,
  loadSky,
  loadSurface,
  loadTexture,
  type LoadTextureOptions,
  type MaterialSanitizeReport,
  metreBox,
  metreUv,
  pickPart,
  type PickPartOptions,
  releaseModelCache,
  releaseTextureCache,
  sanitizeMaterials,
  type SanitizeMaterialsOptions,
  scatterModel,
  type ScatterOptions,
  setModelTextureLoader,
  setSurfaceTextureLoader,
  type SkyOptions,
  splitSun,
  standModel,
  type SurfaceOptions,
  toFloatAttributes,
} from "./assets";
import {
  bakeBounceLight,
  bakeTwoBounceRoomEnv,
  type BounceLight,
  type BounceLightOptions,
  capSkySun,
  prewarmShaders,
  type PrewarmShadersOptions,
  type TwoBounceRoomEnvOptions,
} from "./bounce";
import { bakeToStaticTexture, type BakeStaticTextureOptions } from "./canvas";
import { createHighlight, createOutlineHighlight, pulseEnvelope } from "./highlight";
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
  isShadowPractical,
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
} from "./lights";
import { hasMaterialHook, removeMaterialHook } from "./material-hooks";
import { disposeProceduralNoiseField } from "./procedural-pbr";
import { installStablePCF, isStablePCFInstalled, type StablePCFOptions } from "./shadows";
import {
  createParticleEmitter,
  createParticleField,
  EMITTER_PRESETS,
  type EmitterPresetName,
  PARTICLE_PRESETS,
  type ParticlePresetName,
} from "./particles";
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
} from "./post";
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
} from "./shaders";
import {
  BACKDROP_PRESET_IDS,
  BACKDROP_PRESETS,
  createCelestialDisc,
  createCloudLayer,
  createDualHdriSky,
  createHorizonSkirt,
  createPhysicalSkyDome,
  createSkyDome,
  createStarfield,
  createStudioBackdrop,
  createVolumetricCloudDome,
  type DualHdriSkyEntry,
  type DualHdriSkyHandle,
  type DualHdriSkyMix,
  type DualHdriSkyOptions,
  type HorizonSkirtHandle,
  type HorizonSkirtOptions,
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
  TROPICAL_SKY_FILES,
  VOLUMETRIC_CLOUD_PRESET_IDS,
  VOLUMETRIC_CLOUD_PRESETS,
  type VolumetricCloudDomeHandle,
  type VolumetricCloudDomeOptions,
  type VolumetricCloudPreset,
  type VolumetricCloudPresetId,
  type VolumetricCloudQuality,
  type VolumetricCloudSpec,
  type VolumetricCloudUniforms,
} from "./sky";
import {
  ANALYTIC_WATER_PRESET_IDS,
  ANALYTIC_WATER_PRESETS,
  type AnalyticWaterHandle,
  type AnalyticWaterOptions,
  type AnalyticWaterPreset,
  type AnalyticWaterPresetName,
  type AnalyticWaterUniforms,
  clearGlass,
  type ClearGlassOptions,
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
} from "./surfaces";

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
  bakeToStaticTexture,
  bakeTwoBounceRoomEnv,
  capSkySun,
  capTextures,
  clearAssetCaches,
  clearGlass,
  computeDirectionalShadowBias,
  computeUpstageRig,
  createAnalyticWater,
  createAreaLight,
  createCausticsPlane,
  createCelestialDisc,
  createCloudLayer,
  createDualHdriSky,
  createEnvironment,
  createFilmRenderer,
  createFlame,
  createGoboTexture,
  createGodraysPass,
  createHazeLayer,
  createHighlight,
  createHorizonSkirt,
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
  keyOffSun,
  LIGHT_PRESET_IDS,
  LIGHT_PRESETS,
  lightsAt,
  loadHDREnvironment,
  loadSky,
  loadSurface,
  loadTexture,
  LOOKDEV_PROFILE_IDS,
  LOOKDEV_PROFILES,
  MATERIAL_PRESET_IDS,
  MATERIAL_PRESETS,
  metreBox,
  metreUv,
  mixOklabHex,
  OpticalFinishEffect,
  PARTICLE_PRESETS,
  PHYSICAL_SKY_PRESET_IDS,
  PHYSICAL_SKY_PRESETS,
  pickPart,
  prewarmShaders,
  pulseEnvelope,
  relativeKeyAngleDeg,
  releaseModelCache,
  releaseTextureCache,
  resolveOpticalFinishConfig,
  resolvePostConfig,
  sanitizeMaterials,
  scatterModel,
  setModelTextureLoader,
  setSurfaceTextureLoader,
  SCREEN_EFFECT_PRESET_IDS,
  SCREEN_EFFECT_PRESETS,
  SKY_PRESET_IDS,
  SKY_PRESETS,
  TROPICAL_SKY_FILES,
  SSS_PRESET_IDS,
  SSS_PRESETS,
  standModel,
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
  BakeStaticTextureOptions,
  BounceLight,
  BounceLightOptions,
  ClearGlassOptions,
  ContrastRatio,
  CreateShaderMaterialOptions,
  DualHdriSkyEntry,
  DualHdriSkyHandle,
  DualHdriSkyMix,
  DualHdriSkyOptions,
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
  HorizonSkirtHandle,
  HorizonSkirtOptions,
  KelvinPair,
  KelvinPairId,
  LightingRig,
  LightingRigOptions,
  LightsState,
  LoadModelOptions,
  LoadTextureOptions,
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
  PrewarmShadersOptions,
  ProceduralReliefMode,
  ProceduralReliefOptions,
  RealismDefaultsOptions,
  RealismDefaultsResult,
  ResolvedOpticalFinishConfig,
  SanitizeMaterialsOptions,
  ShaderTimeHandle,
  SkyOptions,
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
  TwoBounceRoomEnvOptions,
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
} from "./day-night";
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
} from "./decals";
export {
  blurPx,
  CinemaBokehEffect,
  type CinemaBokehOptions,
  type DofUpdate,
  makeDof,
} from "./dof";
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
} from "./gobo";
export {
  ADJUSTMENTS,
  DitherEffect,
  finishStrength,
  type Grade,
  fisheyeCaptureTan,
  gradeLUT,
  hasGradeEffect,
  type LensDistortionOptions,
  LensEffect,
  makeAdjustments,
  makeLayerAdjustments,
} from "./grade";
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
} from "./grass";
export {
  clearModelTextureLoader,
  clearSurfaceTextureLoader,
  type Equirect,
  getModelTextureLoader,
  getSurfaceTextureLoader,
  type HdriSun,
  hdriSun,
  isShadowPractical,
  loadModel,
  type PickPartOptions,
  type ScatterOptions,
  splitSun,
  toFloatAttributes,
};
export type {
  SunArcOptions,
  SunArcPhase,
  SunArcState,
  UpstageRigOptions,
  UpstageRigResult,
  WarmEdgeOptions,
} from "./lighting-craft";
export {
  type BoxProbeHandle,
  type BoxProbeOptions,
  type CinemaEnvironmentFormat,
  type CinemaEnvironmentOptions,
  detectEnvironmentFormat,
  loadCinemaEnvironment,
} from "./lights";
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
} from "./looks";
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
} from "./lut";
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
} from "./material-hooks";
export {
  createCurlNoiseTexture3D,
  createRainSheet,
  type CurlNoiseTexture3DOptions,
  type RainHeadlightInput,
  type RainRoofBoxInput,
  type RainSheetHandle,
  type RainSheetOptions,
} from "./particles";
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
} from "./pbr-presets";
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
} from "./post";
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
} from "./post-optics";
export {
  ALL_GLSL_CHUNK_IDS,
  type AnyGlslChunkId,
  applyBoxProjectedIBL,
  applyFoliageCutout,
  applyParallaxOcclusion,
  applySpecularAA,
  applySurfaceDotGrid,
  applyTriplanarSplat,
  applyWireframeScanReveal,
  type BoxProjectedIBLProbe,
  EXTENDED_GLSL_CHUNK_IDS,
  type ExtendedGlslChunkId,
  type FoliageCutoutDither,
  type FoliageCutoutHandle,
  type FoliageCutoutOptions,
  type FoliageWindHandle,
  type ParallaxHeightChannel,
  type ParallaxOcclusionOptions,
  patchIridescence,
  type PatchIridescenceOptions,
  type SpecularAAMode,
  type SpecularAAOptions,
  type SurfaceDotGridOptions,
  type SurfaceWeatheringEdgeWear,
  type SurfaceWeatheringPeelingPaint,
  type SurfaceWeatheringRainRipples,
  type SurfaceWeatheringSnow,
  type TriplanarSplatOptions,
  updateSurfaceWeatheringTime,
  type WaterCausticsMode,
  type WireframeScanRevealHandle,
  type WireframeScanRevealOptions,
} from "./shaders";
export {
  applyShadowCastHierarchy,
  type CascadedSunHandle,
  type CascadedSunOptions,
  configureShadowLight,
  createCascadedSun,
  createSplitShadowRig,
  disablePCSS,
  enablePCSS,
  followSunShadow,
  holdShotLenses,
  shotLensTimes,
  installStablePCF,
  isPCSSEnabled,
  isStablePCFInstalled,
  type PCSSHandle,
  type PCSSOptions,
  type PCSSValidation,
  type ShadowCastHierarchyOptions,
  type ShadowCastHierarchyResult,
  type ShadowCastingLight,
  type ShadowLightConfig,
  type ShadowLightHandle,
  snapShadowCamera,
  type SplitShadowRigHandle,
  type SplitShadowRigOptions,
  type StablePCFHandle,
  type StablePCFOptions,
  uninstallStablePCF,
  validatePCSSRenderer,
} from "./shadows";
export {
  type AnalyticWaterFlowMode,
  applyGrazingSilhouetteFade,
  applyJointedGrout,
  applyRoadPaint,
  applySeaTimber,
  applyWeatherStreaks,
  createGlassEdge,
  createInteriorWindowMaterial,
  createLiquidMeniscus,
  createRainGlassMaterial,
  createRoomGlass,
  createSafetyDots,
  createStoneSlab,
  type GlassEdgeHandle,
  type GlassEdgeOptions,
  type GrazingSilhouetteFadeOptions,
  type InteriorWindowMaterialHandle,
  type InteriorWindowMaterialOptions,
  type JointedGroutOptions,
  type LiquidMeniscusHandle,
  type LiquidMeniscusOptions,
  type RainGlassMaterialHandle,
  type RainGlassMaterialOptions,
  type RoadPaintOptions,
  type RoomGlassOptions,
  RoomPaneBatch,
  type SafetyDotsHandle,
  type SafetyDotsOptions,
  type SeaTimberHandle,
  type SeaTimberOptions,
  type StoneSlabOptions,
  type WeatherStreaksOptions,
} from "./surfaces";
export {
  applySheetTexture,
  applyWorldUV,
  fixFalseMetals,
  type LoadBitmapOptions,
  loadImageBitmap,
  metreTexture,
  normalizeAlbedo,
  repaintAlbedo,
  type RepaintAlbedoOptions,
  type WorldUVOptions,
} from "./assets";
export {
  applyDirectionalLightMap,
  applyIblDiffuseScale,
  applyRoomClampedProbe,
  attachBakedLightmap,
  type AttachBakedLightmapOptions,
  type AttachBakedLightmapResult,
  type BakedLightmapFormat,
  type BakedLightmapHandle,
  bakeRoomField,
  bakeSkyFadeProbe,
  bakeStreetField,
  createPolishedProbe,
  createSpotBounceRSM,
  type DirectionalLightMapOptions,
  followRoomFields,
  furnishRoomField,
  loadBakedLightmap,
  type LoadBakedLightmapOptions,
  mirrorRoomProbe,
  type PolishedProbeOptions,
  type RoomClampedProbeOptions,
  type RoomLightField,
  type RoomLightFieldSpec,
  type RoomProbeBounds,
  type SkyFadeProbeOptions,
  type SpotBounceRSMHandle,
  type SpotBounceRSMOptions,
  type StreetFieldOptions,
} from "./bounce";
export {
  createStainedGlassLight,
  type StainedGlassLightHandle,
  type StainedGlassLightOptions,
} from "./gobo";
export {
  createDualCascadeSun,
  type DualCascadeSunHandle,
  type DualCascadeSunOptions,
  shareSkyLight,
  unshareSkyLight,
} from "./lights";
export {
  AIR_CUSHION_GLOW,
  type AirCushionHandle,
  type AirCushionOptions,
  type CasingsHandle,
  type CasingsOptions,
  createAirCushion,
  createCasings,
  createGlowingHoop,
  createGlowingStreaks,
  createMuzzleFlash,
  createPuffCloud,
  createSandBurst,
  createTracers,
  createWaterSplashes,
  createWaterSpray,
  type GlowingHoopHandle,
  type GlowingStreaksHandle,
  type GlowStreak,
  type MuzzleFlashHandle,
  type MuzzleFlashOptions,
  popInEnvelope,
  type PuffCloudHandle,
  type PuffCloudOptions,
  type PuffParticle,
  type SandBurstHandle,
  type SandBurstOptions,
  type SandHit,
  type SpentCase,
  type SplashHit,
  type SprayBurst,
  type Tracer,
  type TracersHandle,
  type WaterSplashesHandle,
  type WaterSplashesOptions,
  type WaterSprayHandle,
  type WaterSprayOptions,
} from "./particles";
export {
  createDuskDome,
  createProceduralMoonTexture,
  type DuskDomeHandle,
  type DuskDomeOptions,
  type ProceduralMoonTextureOptions,
} from "./sky";
export {
  acquireProceduralNoiseField,
  createMetalStudioCards,
  createPeriodicNoise3D,
  createProceduralCloth,
  createProceduralMetal,
  createProceduralPaper,
  createProceduralPlaster,
  createProceduralPoolTile,
  createProceduralStone,
  createProceduralWood,
  disposeProceduralNoiseField,
  disposeProceduralPbrCaches,
  type MetalStudioCardsHandle,
  type MetalStudioCardsOptions,
  type PeriodicNoise3DOptions,
  type ProceduralClothOptions,
  type ProceduralClothPreset,
  type ProceduralClothWeave,
  type ProceduralMetalAlloy,
  type ProceduralMetalFinish,
  type ProceduralMetalOptions,
  type ProceduralPaperOptions,
  type ProceduralPaperStock,
  type ProceduralPlasterOptions,
  type ProceduralPoolTileOptions,
  type ProceduralStoneKind,
  type ProceduralStoneOptions,
  type ProceduralWoodFinish,
  type ProceduralWoodOptions,
  type ProceduralWoodSpecies,
} from "./procedural-pbr";
export * from "./birds";
export * from "./coastal-fx";
export * from "./contact";
export * from "./forest";
export * from "./nature";
export * from "./set-kit";
export {
  CINEMA_TRANSITION_IDS,
  cinemaTransitions,
  type CinemaTransitionId,
  hasTransitionExtension,
  registerCinemaTransitions,
  registerTransitionExtension,
  unregisterTransitionExtension,
} from "./transition-extension";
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
} from "./transitions";
export {
  createVdbVolume,
  type VdbGridInfo,
  type VdbSequenceManifest,
  type VdbSource,
  type VdbVolumeHandle,
  type VdbVolumeOptions,
} from "./vdb";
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
} from "./volumetric-fx";
export {
  createFftOcean,
  type FftOceanHandle,
  type FftOceanOptions,
  type FftOceanQuality,
  JERLOV_WATER_PROFILES,
  type JerlovWaterProfile,
} from "./water-fft";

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
  renderer: THREE.WebGLRenderer,
  transcoderPath: string | false | undefined = "/__basis/",
): { loader: KTX2Loader; dispose: () => void } | null {
  if (
    transcoderPath === false ||
    typeof Worker === "undefined" ||
    typeof renderer.getContext !== "function"
  ) {
    return null;
  }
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
    const gl = renderer.getContext();
    if (!gl) return null;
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

export function setupLookdev(opts: SetupLookdevOptions): LookdevHandle {
  const { canvas, width, height, scene, camera, draft = false } = opts;

  const rollback: (() => void)[] = [];
  let renderer: THREE.WebGLRenderer;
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

    renderer = createFilmRenderer(canvas, width, height, opts.renderer);
    rollback.push(() => renderer.dispose());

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
    renderer.dispose();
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
  renderer: THREE.WebGLRenderer,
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
