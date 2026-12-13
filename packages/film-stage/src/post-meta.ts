export type ToneMapName = "agx" | "neutral" | "aces";
export type AgxLook = "base" | "punchy" | "golden" | "needle";

export type AOQualityMode =
  | "Performance"
  | "Low"
  | "Medium"
  | "High"
  | "Ultra"
  | "Neural-Low"
  | "Neural-Medium"
  | "Neural-High";

export interface BloomConfig {
  intensity: number;
  luminanceThreshold: number;
  luminanceSmoothing: number;
  mipmapBlur: boolean;
  radius?: number;
}

export interface VignetteConfig {
  offset: number;
  darkness: number;
}

export interface OpticalFinishConfig {
  vignette?: number;
  grain?: number;
  grainFps?: number;
  fovDeg?: number;
  rgbGrain?: boolean;
  grainScaleRgb?: readonly [number, number, number];
  gateWeave?: number;
  gateWeaveFps?: number;
}

export interface ResolvedOpticalFinishConfig {
  vignette: number;
  grain: number;
  grainFps: number;
  fovDeg: number;
  rgbGrain?: boolean;
  grainScaleRgb?: readonly [number, number, number];
  gateWeave?: number;
  gateWeaveFps?: number;
}

export interface PhysicalHalationConfig {
  intensity: number;
  threshold: number;
  smoothing: number;
  tint: readonly [number, number, number];
  spread: number;
}

export interface ContactShadowConfig {
  intensity: number;
  maxDistance: number;
  thickness: number;
  steps: number;
  bias: number;
  edgeFade: number;
  sunDir?: readonly [number, number, number] | null;
}

export interface LensFlareConfig {
  intensity: number;
  threshold: number;
  ghostCount: number;
  haloRadius: number;
  starburstIntensity: number;
  blades: number;
  dispersion: number;
}

export interface AnamorphicStreakConfig {
  intensity: number;
  threshold: number;
  smoothing: number;
  stretch: number;
  tint: readonly [number, number, number];
}

export interface CasSharpenConfig {
  sharpness: number;
}

export interface HeatHazeConfig {
  intensity: number;
  frequency: number;
  speed: number;
  plumeMask: number;
  shockwaveRadius: number;
  shockwaveWidth: number;
  shockwaveStrength: number;
  shockwaveCenter: readonly [number, number];
}

export interface RainGlassConfig {
  intensity: number;
  scale: number;
  speed: number;
  blur: number;
  refraction: number;
  trailLength: number;
}

export interface SkinSSSConfig {
  strength: number;
  width: number;
  depthFalloff: number;
  fovDeg: number;
}

export interface VolumetricFogConfig {
  intensity: number;
  density: number;
  heightFalloff: number;
  baseHeight: number;
  anisotropy: number;
  steps: number;
  maxDistance: number;
  noiseStrength: number;
  noiseScale: number;
  fogColor: readonly [number, number, number];
  sunColor: readonly [number, number, number];
  sunDir?: readonly [number, number, number] | null;
}

export interface AOConfig {
  aoRadius: number;
  distanceFalloff: number;
  intensity: number;
  halfRes?: boolean;
  qualityMode?: AOQualityMode;
  color?: string | number;
  transparencyAware?: boolean;
}

export interface LookdevProfile {
  toneMapping: ToneMapName;
  agxLook?: AgxLook;
  bloom: BloomConfig;
  vignette: VignetteConfig | false;
  opticalFinish?: OpticalFinishConfig | false;
  contactShadow?: Partial<ContactShadowConfig> | false;
  physicalHalation?: Partial<PhysicalHalationConfig> | false;
  casSharpen?: Partial<CasSharpenConfig> | number | false;
  ao: AOConfig;
  saturation: number;
  dither: number;
}

export const LOOKDEV_PROFILES = {
  "explainer-clean": {
    toneMapping: "neutral",
    bloom: {
      intensity: 0.25,
      luminanceThreshold: 4.0,
      luminanceSmoothing: 0.2,
      mipmapBlur: true,
    },
    vignette: false,
    ao: { aoRadius: 0.8, distanceFalloff: 1.0, intensity: 1.8 },
    saturation: 0,
    dither: 50,
  },
  photoreal: {
    toneMapping: "agx",
    agxLook: "base",
    bloom: {
      intensity: 0.22,
      luminanceThreshold: 2.8,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
      radius: 0.65,
    },
    vignette: false,
    opticalFinish: { vignette: 0.14, grain: 0.005, grainFps: 24 },
    contactShadow: {
      intensity: 0.45,
      maxDistance: 0.65,
      thickness: 0.08,
      steps: 10,
      bias: 0.015,
      edgeFade: 0.1,
    },
    physicalHalation: {
      intensity: 0.18,
      threshold: 2.8,
      smoothing: 0.25,
      tint: [1.0, 0.18, 0.04],
      spread: 1.0,
    },
    casSharpen: { sharpness: 0.15 },
    ao: { aoRadius: 0.45, distanceFalloff: 0.85, intensity: 1.6, transparencyAware: false },
    saturation: 0,
    dither: 35,
  },
  cinematic: {
    toneMapping: "agx",
    bloom: {
      intensity: 0.24,
      luminanceThreshold: 2.5,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
    },
    vignette: false,
    ao: { aoRadius: 0.5, distanceFalloff: 0.8, intensity: 2.0 },
    saturation: 0,
    dither: 35,
  },
  "outdoor-natural": {
    toneMapping: "agx",
    bloom: {
      intensity: 0.35,
      luminanceThreshold: 3.8,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
    },
    vignette: false,
    ao: { aoRadius: 0.8, distanceFalloff: 1.0, intensity: 2.0 },
    saturation: 0,
    dither: 35,
  },
  "neon-night": {
    toneMapping: "neutral",
    bloom: {
      intensity: 0.7,
      luminanceThreshold: 0.85,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
      radius: 0.7,
    },
    vignette: { offset: 0.32, darkness: 0.4 },
    ao: { aoRadius: 0.8, distanceFalloff: 0.8, intensity: 2.0 },
    saturation: 0,
    dither: 45,
  },
  "outdoor-vivid": {
    toneMapping: "neutral",
    bloom: {
      intensity: 0.3,
      luminanceThreshold: 3.5,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
    },
    vignette: false,
    ao: { aoRadius: 0.7, distanceFalloff: 1.0, intensity: 1.8 },
    saturation: 0.08,
    dither: 30,
  },
  "medical-clinical": {
    toneMapping: "neutral",
    bloom: {
      intensity: 0.18,
      luminanceThreshold: 4.5,
      luminanceSmoothing: 0.2,
      mipmapBlur: true,
    },
    vignette: false,
    ao: { aoRadius: 0.5, distanceFalloff: 0.8, intensity: 1.6 },
    saturation: -0.04,
    dither: 45,
  },
  "xray-cutaway": {
    toneMapping: "neutral",
    bloom: {
      intensity: 0.55,
      luminanceThreshold: 1.0,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
      radius: 0.75,
    },
    vignette: { offset: 0.35, darkness: 0.35 },
    ao: { aoRadius: 0.6, distanceFalloff: 0.8, intensity: 1.6 },
    saturation: 0.05,
    dither: 50,
  },
  "horror-dark": {
    toneMapping: "agx",
    bloom: {
      intensity: 0.5,
      luminanceThreshold: 1.0,
      luminanceSmoothing: 0.3,
      mipmapBlur: true,
    },
    vignette: { offset: 0.26, darkness: 0.58 },
    ao: { aoRadius: 0.9, distanceFalloff: 0.9, intensity: 2.6 },
    saturation: -0.18,
    dither: 50,
  },
  "documentary-grit": {
    toneMapping: "agx",
    bloom: {
      intensity: 0.28,
      luminanceThreshold: 2.2,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
    },
    vignette: { offset: 0.34, darkness: 0.32 },
    ao: { aoRadius: 0.7, distanceFalloff: 0.9, intensity: 2.2 },
    saturation: -0.1,
    dither: 40,
  },
  "warm-nostalgic": {
    toneMapping: "agx",
    bloom: {
      intensity: 0.5,
      luminanceThreshold: 1.4,
      luminanceSmoothing: 0.3,
      mipmapBlur: true,
      radius: 0.85,
    },
    vignette: { offset: 0.3, darkness: 0.38 },
    ao: { aoRadius: 0.6, distanceFalloff: 0.9, intensity: 1.9 },
    saturation: 0.06,
    dither: 40,
  },
  "underwater-deep": {
    toneMapping: "agx",
    bloom: {
      intensity: 0.45,
      luminanceThreshold: 1.5,
      luminanceSmoothing: 0.3,
      mipmapBlur: true,
    },
    vignette: { offset: 0.28, darkness: 0.45 },
    ao: { aoRadius: 1.0, distanceFalloff: 1.0, intensity: 2.2 },
    saturation: 0.04,
    dither: 50,
  },
  "space-crisp": {
    toneMapping: "neutral",
    bloom: {
      intensity: 0.6,
      luminanceThreshold: 1.3,
      luminanceSmoothing: 0.2,
      mipmapBlur: true,
      radius: 0.65,
    },
    vignette: false,
    ao: { aoRadius: 0.6, distanceFalloff: 0.8, intensity: 1.5 },
    saturation: 0,
    dither: 45,
  },
} as const satisfies Record<string, LookdevProfile>;

export type LookdevProfileId = keyof typeof LOOKDEV_PROFILES;

export const LOOKDEV_PROFILE_IDS = Object.keys(LOOKDEV_PROFILES) as LookdevProfileId[];

const VALID_TONE_MAPS: readonly ToneMapName[] = ["agx", "neutral", "aces"];
const VALID_AGX_LOOKS: readonly AgxLook[] = ["base", "punchy", "golden", "needle"];
const DEFAULT_VIGNETTE: VignetteConfig = { offset: 0.3, darkness: 0.45 };
export const DEFAULT_NAN_SCRUB_MAX_RADIANCE = 65504;
export const DEFAULT_OPTICAL_FINISH: Readonly<ResolvedOpticalFinishConfig> = {
  vignette: 0.14,
  grain: 0.005,
  grainFps: 24,
  fovDeg: 45,
};
export const DEFAULT_CONTACT_SHADOW: Readonly<ContactShadowConfig> = {
  intensity: 0.45,
  maxDistance: 0.65,
  thickness: 0.08,
  steps: 10,
  bias: 0.015,
  edgeFade: 0.1,
};
export const DEFAULT_PHYSICAL_HALATION: Readonly<PhysicalHalationConfig> = {
  intensity: 0.18,
  threshold: 2.8,
  smoothing: 0.25,
  tint: [1.0, 0.18, 0.04],
  spread: 1.0,
};
export const DEFAULT_LENS_FLARE: Readonly<LensFlareConfig> = {
  intensity: 0.28,
  threshold: 2.6,
  ghostCount: 5,
  haloRadius: 0.42,
  starburstIntensity: 0.22,
  blades: 6,
  dispersion: 0.014,
};
export const DEFAULT_ANAMORPHIC_STREAK: Readonly<AnamorphicStreakConfig> = {
  intensity: 0.32,
  threshold: 2.4,
  smoothing: 0.25,
  stretch: 1.0,
  tint: [0.35, 0.62, 1.0],
};
export const DEFAULT_CAS_SHARPEN: Readonly<CasSharpenConfig> = {
  sharpness: 0.15,
};
export const DEFAULT_HEAT_HAZE: Readonly<HeatHazeConfig> = {
  intensity: 0.008,
  frequency: 14,
  speed: 1.8,
  plumeMask: 0.65,
  shockwaveRadius: 0,
  shockwaveWidth: 0.08,
  shockwaveStrength: 0,
  shockwaveCenter: [0.5, 0.5],
};
export const DEFAULT_RAIN_GLASS: Readonly<RainGlassConfig> = {
  intensity: 0.65,
  scale: 6.0,
  speed: 0.45,
  blur: 0.35,
  refraction: 0.025,
  trailLength: 0.6,
};
export const DEFAULT_SKIN_SSS: Readonly<SkinSSSConfig> = {
  strength: 0.45,
  width: 0.018,
  depthFalloff: 0.12,
  fovDeg: 45,
};
export const DEFAULT_VOLUMETRIC_FOG: Readonly<VolumetricFogConfig> = {
  intensity: 0.85,
  density: 0.025,
  heightFalloff: 0.18,
  baseHeight: 0,
  anisotropy: 0.62,
  steps: 20,
  maxDistance: 80,
  noiseStrength: 0.35,
  noiseScale: 0.08,
  fogColor: [0.68, 0.76, 0.86],
  sunColor: [1.0, 0.92, 0.78],
};

const clampRange = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function resolveOpticalFinishConfig(
  cfg?: OpticalFinishConfig,
  base?: OpticalFinishConfig | false,
): ResolvedOpticalFinishConfig {
  const b = base && typeof base === "object" ? base : undefined;
  const out: ResolvedOpticalFinishConfig = {
    vignette: clampRange(
      cfg?.vignette,
      0,
      1,
      clampRange(b?.vignette, 0, 1, DEFAULT_OPTICAL_FINISH.vignette),
    ),
    grain: clampRange(
      cfg?.grain,
      0,
      0.25,
      clampRange(b?.grain, 0, 0.25, DEFAULT_OPTICAL_FINISH.grain),
    ),
    grainFps: clampRange(
      cfg?.grainFps,
      1,
      120,
      clampRange(b?.grainFps, 1, 120, DEFAULT_OPTICAL_FINISH.grainFps),
    ),
    fovDeg: clampRange(
      cfg?.fovDeg,
      5,
      160,
      clampRange(b?.fovDeg, 5, 160, DEFAULT_OPTICAL_FINISH.fovDeg),
    ),
  };
  const rgbGrain = cfg?.rgbGrain ?? b?.rgbGrain;
  if (rgbGrain !== undefined) out.rgbGrain = Boolean(rgbGrain);
  const scaleRgb = cfg?.grainScaleRgb ?? b?.grainScaleRgb;
  if (scaleRgb !== undefined) {
    out.grainScaleRgb = [
      clampRange(scaleRgb[0], 0, 4, 1.0),
      clampRange(scaleRgb[1], 0, 4, 0.88),
      clampRange(scaleRgb[2], 0, 4, 1.18),
    ];
  }
  const gateWeave = cfg?.gateWeave ?? b?.gateWeave;
  if (gateWeave !== undefined) out.gateWeave = clampRange(gateWeave, 0, 0.9, 0);
  const gateWeaveFps = cfg?.gateWeaveFps ?? b?.gateWeaveFps;
  if (gateWeaveFps !== undefined) out.gateWeaveFps = clampRange(gateWeaveFps, 1, 120, 24);
  return out;
}

export interface PostConfigOptions {
  profile?: LookdevProfileId;
  toneMapping?: ToneMapName;
  agxLook?: AgxLook;
  nanScrub?: number | false;
  bloom?: Partial<BloomConfig> | false;
  vignette?: Partial<VignetteConfig> | false;
  opticalFinish?: OpticalFinishConfig | false;
  contactShadow?: Partial<ContactShadowConfig> | boolean;
  physicalHalation?: Partial<PhysicalHalationConfig> | boolean;
  lensFlare?: Partial<LensFlareConfig> | boolean;
  anamorphicStreak?: Partial<AnamorphicStreakConfig> | boolean;
  casSharpen?: number | Partial<CasSharpenConfig> | boolean;
  heatHaze?: Partial<HeatHazeConfig> | boolean;
  rainGlass?: Partial<RainGlassConfig> | boolean;
  skinSSS?: Partial<SkinSSSConfig> | boolean;
  volumetricFog?: Partial<VolumetricFogConfig> | boolean;
  ao?: Partial<AOConfig> | false;
  saturation?: number;
  dither?: number;
  multisampling?: number;
  smaa?: boolean;
  dof?: boolean;
  draft?: boolean;
}

export interface ResolvedPostConfig {
  profile: LookdevProfileId;
  toneMapping: ToneMapName;
  agxLook: AgxLook;
  nanScrub: number | false;
  bloom: BloomConfig | false;
  vignette: VignetteConfig | false;
  opticalFinish: ResolvedOpticalFinishConfig | false;
  contactShadow: ContactShadowConfig | false;
  physicalHalation: PhysicalHalationConfig | false;
  lensFlare: LensFlareConfig | false;
  anamorphicStreak: AnamorphicStreakConfig | false;
  casSharpen: CasSharpenConfig | false;
  heatHaze: HeatHazeConfig | false;
  rainGlass: RainGlassConfig | false;
  skinSSS: SkinSSSConfig | false;
  volumetricFog: VolumetricFogConfig | false;
  ao: AOConfig | false;
  saturation: number;
  dither: number;
  multisampling: number;
  smaa: boolean;
  dof: boolean;
  draft: boolean;
}

function mergeDefined<T extends object>(base: T, overrides?: Partial<T>): T {
  const out = { ...base };
  if (!overrides) return out;
  for (const [k, v] of Object.entries(overrides) as [keyof T, T[keyof T]][]) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function resolveOptionalConfig<T extends object>(
  opt: Partial<T> | boolean | undefined,
  defaults: Readonly<T>,
  profileBase?: Partial<T> | false,
  defaultOn = false,
): T | false {
  if (opt === false) return false;
  const baseObj =
    profileBase && typeof profileBase === "object"
      ? mergeDefined<T>({ ...defaults }, profileBase)
      : { ...defaults };
  if (opt === true) return baseObj;
  if (opt === undefined) {
    if (profileBase && typeof profileBase === "object") return baseObj;
    return defaultOn ? baseObj : false;
  }
  return mergeDefined<T>(baseObj, opt);
}

export function resolvePostConfig(opts: PostConfigOptions = {}): ResolvedPostConfig {
  const profileId: LookdevProfileId = opts.profile === undefined ? "cinematic" : opts.profile;
  if (typeof profileId !== "string" || !Object.hasOwn(LOOKDEV_PROFILES, profileId)) {
    throw new Error(
      `Unknown lookdev profile ${JSON.stringify(opts.profile)}. Expected one of: ${LOOKDEV_PROFILE_IDS.join(", ")}`,
    );
  }
  const base: LookdevProfile = LOOKDEV_PROFILES[profileId];

  const toneMapping = opts.toneMapping ?? base.toneMapping;
  if (typeof toneMapping !== "string" || !VALID_TONE_MAPS.includes(toneMapping)) {
    throw new Error(
      `Unknown toneMapping ${JSON.stringify(opts.toneMapping)}. Expected one of: ${VALID_TONE_MAPS.join(", ")}`,
    );
  }

  const agxLook = opts.agxLook ?? base.agxLook ?? "base";
  if (typeof agxLook !== "string" || !VALID_AGX_LOOKS.includes(agxLook)) {
    throw new Error(
      `Unknown agxLook ${JSON.stringify(opts.agxLook)}. Expected one of: ${VALID_AGX_LOOKS.join(", ")}`,
    );
  }

  const draft = opts.draft ?? false;

  const nanScrub: number | false =
    opts.nanScrub === false
      ? false
      : clampRange(opts.nanScrub, 1, 65504, DEFAULT_NAN_SCRUB_MAX_RADIANCE);

  const bloom: BloomConfig | false =
    opts.bloom === false ? false : mergeDefined<BloomConfig>({ ...base.bloom }, opts.bloom);

  const vignette: VignetteConfig | false =
    opts.vignette === false
      ? false
      : opts.vignette === undefined
        ? base.vignette
          ? { ...base.vignette }
          : false
        : mergeDefined<VignetteConfig>(
            base.vignette ? { ...base.vignette } : { ...DEFAULT_VIGNETTE },
            opts.vignette,
          );

  const opticalFinish: ResolvedOpticalFinishConfig | false =
    opts.opticalFinish === false
      ? false
      : opts.opticalFinish === undefined
        ? base.opticalFinish
          ? resolveOpticalFinishConfig(undefined, base.opticalFinish)
          : false
        : resolveOpticalFinishConfig(opts.opticalFinish, base.opticalFinish);

  const contactShadow = resolveOptionalConfig<ContactShadowConfig>(
    opts.contactShadow,
    DEFAULT_CONTACT_SHADOW,
    base.contactShadow,
    false,
  );
  const physicalHalation = resolveOptionalConfig<PhysicalHalationConfig>(
    opts.physicalHalation,
    DEFAULT_PHYSICAL_HALATION,
    base.physicalHalation,
    false,
  );
  const lensFlare = resolveOptionalConfig<LensFlareConfig>(opts.lensFlare, DEFAULT_LENS_FLARE);
  const anamorphicStreak = resolveOptionalConfig<AnamorphicStreakConfig>(
    opts.anamorphicStreak,
    DEFAULT_ANAMORPHIC_STREAK,
  );
  const profileCas =
    typeof base.casSharpen === "number"
      ? { sharpness: base.casSharpen }
      : base.casSharpen;
  const optCas =
    typeof opts.casSharpen === "number"
      ? opts.casSharpen <= 0
        ? false
        : { sharpness: opts.casSharpen }
      : opts.casSharpen;
  const casSharpen = resolveOptionalConfig<CasSharpenConfig>(
    optCas,
    DEFAULT_CAS_SHARPEN,
    profileCas,
    false,
  );
  const heatHaze = resolveOptionalConfig<HeatHazeConfig>(opts.heatHaze, DEFAULT_HEAT_HAZE);
  const rainGlass = resolveOptionalConfig<RainGlassConfig>(opts.rainGlass, DEFAULT_RAIN_GLASS);
  const skinSSS = resolveOptionalConfig<SkinSSSConfig>(opts.skinSSS, DEFAULT_SKIN_SSS);
  const volumetricFog = resolveOptionalConfig<VolumetricFogConfig>(
    opts.volumetricFog,
    DEFAULT_VOLUMETRIC_FOG,
  );

  const ao: AOConfig | false =
    opts.ao === false ? false : mergeDefined<AOConfig>({ ...base.ao }, opts.ao);

  const rawDither = opts.dither ?? base.dither;
  const dither = Number.isFinite(rawDither) ? Math.max(0, rawDither) : 0;

  const rawMsaa = opts.multisampling ?? 4;
  const multisampling = Number.isFinite(rawMsaa) ? Math.max(0, Math.floor(rawMsaa)) : 4;

  const rawSat = opts.saturation ?? base.saturation;
  const saturation = Number.isFinite(rawSat) ? rawSat : base.saturation;

  return {
    profile: profileId,
    toneMapping,
    agxLook,
    nanScrub,
    bloom,
    vignette,
    opticalFinish,
    contactShadow,
    physicalHalation,
    lensFlare,
    anamorphicStreak,
    casSharpen,
    heatHaze,
    rainGlass,
    skinSSS,
    volumetricFog,
    ao,
    saturation,
    dither,
    multisampling,
    smaa: opts.smaa ?? true,
    dof: opts.dof ?? true,
    draft,
  };
}

export type ScreenEffectPresetId =
  | "cctv"
  | "vhs-crt"
  | "night-vision"
  | "thermal"
  | "badJpeg"
  | "halftoneCmyk";

export interface ScreenEffectPreset {
  readonly intensity: number;
  readonly scanlines: number;
  readonly grain: number;
  readonly vignette: number;
  readonly chromaticAberration: number;
  readonly tracking: number;
  readonly tint: readonly [number, number, number];
}

export const SCREEN_EFFECT_PRESETS = {
  cctv: {
    intensity: 1,
    scanlines: 0.28,
    grain: 0.12,
    vignette: 0.35,
    chromaticAberration: 0,
    tracking: 0,
    tint: [0.8, 0.96, 0.86],
  },
  "vhs-crt": {
    intensity: 1,
    scanlines: 0.22,
    grain: 0.1,
    vignette: 0.3,
    chromaticAberration: 0.0045,
    tracking: 0.35,
    tint: [1, 0.99, 0.97],
  },
  "night-vision": {
    intensity: 1,
    scanlines: 0.14,
    grain: 0.16,
    vignette: 0.72,
    chromaticAberration: 0,
    tracking: 0,
    tint: [0.18, 1, 0.28],
  },
  thermal: {
    intensity: 1,
    scanlines: 0.08,
    grain: 0.06,
    vignette: 0.25,
    chromaticAberration: 0,
    tracking: 0,
    tint: [1, 1, 1],
  },
  badJpeg: {
    intensity: 1,
    scanlines: 0,
    grain: 0.04,
    vignette: 0.08,
    chromaticAberration: 0.0025,
    tracking: 0,
    tint: [1, 1, 1],
  },
  halftoneCmyk: {
    intensity: 1,
    scanlines: 0,
    grain: 0.02,
    vignette: 0.12,
    chromaticAberration: 0,
    tracking: 0,
    tint: [1, 1, 1],
  },
} as const satisfies Record<ScreenEffectPresetId, ScreenEffectPreset>;

export const SCREEN_EFFECT_PRESET_IDS = Object.keys(
  SCREEN_EFFECT_PRESETS,
) as ScreenEffectPresetId[];

export interface ScreenEffectOptions {
  intensity?: number;
  scanlines?: number;
  grain?: number;
  vignette?: number;
  chromaticAberration?: number;
  tracking?: number;
  tint?: readonly [number, number, number];
}

const clampUnit = (v: number, fallback: number): number =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;

const nonNeg = (v: number, fallback: number): number =>
  Number.isFinite(v) ? Math.max(0, v) : fallback;

export function resolveScreenEffectConfig(
  preset: ScreenEffectPresetId,
  opts: ScreenEffectOptions = {},
): ScreenEffectPreset {
  if (typeof preset !== "string" || !Object.hasOwn(SCREEN_EFFECT_PRESETS, preset)) {
    throw new Error(
      `Unknown screen effect preset ${JSON.stringify(preset)}. Expected one of: ${SCREEN_EFFECT_PRESET_IDS.join(", ")}`,
    );
  }
  const base = SCREEN_EFFECT_PRESETS[preset];
  const tint: readonly [number, number, number] = opts.tint
    ? [
        nonNeg(opts.tint[0], base.tint[0]),
        nonNeg(opts.tint[1], base.tint[1]),
        nonNeg(opts.tint[2], base.tint[2]),
      ]
    : [...base.tint];
  return {
    intensity: clampUnit(opts.intensity ?? base.intensity, base.intensity),
    scanlines: clampUnit(opts.scanlines ?? base.scanlines, base.scanlines),
    grain: clampUnit(opts.grain ?? base.grain, base.grain),
    vignette: clampUnit(opts.vignette ?? base.vignette, base.vignette),
    chromaticAberration: nonNeg(
      opts.chromaticAberration ?? base.chromaticAberration,
      base.chromaticAberration,
    ),
    tracking: clampUnit(opts.tracking ?? base.tracking, base.tracking),
    tint,
  };
}
