import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export type SkyPresetId =
  | "morning"
  | "dawn"
  | "noon"
  | "golden"
  | "sunset"
  | "twilight"
  | "night"
  | "studio";

export const SKY_PRESET_IDS: readonly SkyPresetId[] = [
  "morning",
  "dawn",
  "noon",
  "golden",
  "sunset",
  "twilight",
  "night",
  "studio",
] as const;

export const DEFAULT_SKY_PRESET: SkyPresetId = "morning";

export const SUN_AZIMUTH_RANGE = { min: 0, max: 360, step: 1 } as const;
export const SUN_ELEVATION_RANGE = { min: -10, max: 88, step: 1 } as const;
export const EXPOSURE_RANGE = { min: 0.5, max: 2.0, step: 0.02 } as const;

export const SKY_STORAGE_KEY = "camera-lab.sky";

export interface SkyState {
  skyPreset: SkyPresetId;
  sunAzimuth: number;
  sunElevation: number;
  exposure: number;
}

export interface SkyDomeParams {
  readonly sunIntensity: number;
  readonly sunAngularRadius: number;
  readonly sunDiskIntensity: number;
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mie: number;
  readonly mieG: number;
  readonly domeExposure: number;
  readonly groundAlbedo: string;
  readonly ambientLift: string;
  readonly starIntensity: number;
  readonly moonIntensity: number;
}

export interface SkyLightingDefaults {
  readonly keyColor: string;
  readonly keyIntensity: number;
  readonly hemiSky: string;
  readonly hemiGround: string;
  readonly hemiIntensity: number;
  readonly rimColor: string;
  readonly rimIntensity: number;
  readonly envIntensity: number;
  readonly fogColor: string;
  readonly fogNear: number;
  readonly fogFar: number;
  readonly backgroundColor: string;
}

export interface SkyPresetMeta {
  readonly id: SkyPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly sunAzimuth: number;
  readonly sunElevation: number;
  readonly exposure: number;
  readonly swatchTop: string;
  readonly swatchBottom: string;
  readonly isStudio: boolean;
  readonly dome: SkyDomeParams;
  readonly lighting: SkyLightingDefaults;
}

export const SKY_PRESETS: Readonly<Record<SkyPresetId, SkyPresetMeta>> = {
  morning: {
    id: "morning",
    label: "Morning",
    shortLabel: "Morn",
    sunAzimuth: 42,
    sunElevation: 38,
    exposure: 1.08,
    swatchTop: "#3272c4",
    swatchBottom: "#cce2f4",
    isStudio: false,
    dome: {
      sunIntensity: 21,
      sunAngularRadius: 0.013,
      sunDiskIntensity: 14,
      turbidity: 1.0,
      rayleigh: 1.05,
      mie: 0.9,
      mieG: 0.78,
      domeExposure: 0.56,
      groundAlbedo: "#6e6a60",
      ambientLift: "#0c1626",
      starIntensity: 0,
      moonIntensity: 0,
    },
    lighting: {
      keyColor: "#fff4e2",
      keyIntensity: 3.1,
      hemiSky: "#a6ccf0",
      hemiGround: "#544c42",
      hemiIntensity: 0.95,
      rimColor: "#c8e0ff",
      rimIntensity: 0.75,
      envIntensity: 0.95,
      fogColor: "#c6dceb",
      fogNear: 28,
      fogFar: 115,
      backgroundColor: "#6da1d4",
    },
  },
  dawn: {
    id: "dawn",
    label: "Dawn",
    shortLabel: "Dawn",
    sunAzimuth: 72,
    sunElevation: 7,
    exposure: 1.12,
    swatchTop: "#31497d",
    swatchBottom: "#f0b49c",
    isStudio: false,
    dome: {
      sunIntensity: 20,
      sunAngularRadius: 0.015,
      sunDiskIntensity: 12,
      turbidity: 1.45,
      rayleigh: 1.18,
      mie: 1.25,
      mieG: 0.8,
      domeExposure: 0.68,
      groundAlbedo: "#56484e",
      ambientLift: "#181428",
      starIntensity: 0.16,
      moonIntensity: 0,
    },
    lighting: {
      keyColor: "#ffc898",
      keyIntensity: 2.65,
      hemiSky: "#8ea2cf",
      hemiGround: "#4a3b42",
      hemiIntensity: 0.85,
      rimColor: "#b7c4f0",
      rimIntensity: 0.8,
      envIntensity: 0.9,
      fogColor: "#d6a89a",
      fogNear: 24,
      fogFar: 98,
      backgroundColor: "#7e7898",
    },
  },
  noon: {
    id: "noon",
    label: "High Noon",
    shortLabel: "Noon",
    sunAzimuth: 28,
    sunElevation: 68,
    exposure: 1.02,
    swatchTop: "#1f5fb8",
    swatchBottom: "#b8dcf5",
    isStudio: false,
    dome: {
      sunIntensity: 22,
      sunAngularRadius: 0.012,
      sunDiskIntensity: 16,
      turbidity: 0.85,
      rayleigh: 1.0,
      mie: 0.75,
      mieG: 0.76,
      domeExposure: 0.5,
      groundAlbedo: "#787368",
      ambientLift: "#081220",
      starIntensity: 0,
      moonIntensity: 0,
    },
    lighting: {
      keyColor: "#fffcf4",
      keyIntensity: 3.6,
      hemiSky: "#98c6f8",
      hemiGround: "#625c52",
      hemiIntensity: 1.05,
      rimColor: "#d6e9ff",
      rimIntensity: 0.6,
      envIntensity: 1.05,
      fogColor: "#cfe3f5",
      fogNear: 32,
      fogFar: 130,
      backgroundColor: "#5c99dc",
    },
  },
  golden: {
    id: "golden",
    label: "Golden Hour",
    shortLabel: "Gold",
    sunAzimuth: 232,
    sunElevation: 13,
    exposure: 1.1,
    swatchTop: "#3a5c91",
    swatchBottom: "#f2b272",
    isStudio: false,
    dome: {
      sunIntensity: 23,
      sunAngularRadius: 0.016,
      sunDiskIntensity: 14,
      turbidity: 1.75,
      rayleigh: 1.12,
      mie: 1.5,
      mieG: 0.83,
      domeExposure: 0.64,
      groundAlbedo: "#604b3a",
      ambientLift: "#1a1116",
      starIntensity: 0,
      moonIntensity: 0,
    },
    lighting: {
      keyColor: "#ffc074",
      keyIntensity: 3.2,
      hemiSky: "#7ea0cc",
      hemiGround: "#543c2c",
      hemiIntensity: 0.84,
      rimColor: "#99b8e6",
      rimIntensity: 0.85,
      envIntensity: 0.92,
      fogColor: "#e0b084",
      fogNear: 24,
      fogFar: 100,
      backgroundColor: "#9b898c",
    },
  },
  sunset: {
    id: "sunset",
    label: "Sunset",
    shortLabel: "Sunset",
    sunAzimuth: 252,
    sunElevation: 4,
    exposure: 1.16,
    swatchTop: "#1f2a52",
    swatchBottom: "#f2784b",
    isStudio: false,
    dome: {
      sunIntensity: 23,
      sunAngularRadius: 0.017,
      sunDiskIntensity: 11,
      turbidity: 2.35,
      rayleigh: 1.18,
      mie: 1.95,
      mieG: 0.85,
      domeExposure: 0.72,
      groundAlbedo: "#4c3830",
      ambientLift: "#1d1118",
      starIntensity: 0.08,
      moonIntensity: 0,
    },
    lighting: {
      keyColor: "#ff904e",
      keyIntensity: 2.55,
      hemiSky: "#6c6e9e",
      hemiGround: "#3c2824",
      hemiIntensity: 0.78,
      rimColor: "#8890cc",
      rimIntensity: 0.9,
      envIntensity: 0.85,
      fogColor: "#c87c5d",
      fogNear: 22,
      fogFar: 90,
      backgroundColor: "#6e4e5c",
    },
  },
  twilight: {
    id: "twilight",
    label: "Blue Hour",
    shortLabel: "Dusk",
    sunAzimuth: 260,
    sunElevation: -3,
    exposure: 1.22,
    swatchTop: "#0e1a3a",
    swatchBottom: "#4e5a8c",
    isStudio: false,
    dome: {
      sunIntensity: 19,
      sunAngularRadius: 0.014,
      sunDiskIntensity: 1.5,
      turbidity: 1.45,
      rayleigh: 1.25,
      mie: 1.1,
      mieG: 0.8,
      domeExposure: 0.88,
      groundAlbedo: "#2a2838",
      ambientLift: "#141c38",
      starIntensity: 0.55,
      moonIntensity: 0.75,
    },
    lighting: {
      keyColor: "#9cbcff",
      keyIntensity: 1.55,
      hemiSky: "#5578b8",
      hemiGround: "#1e2030",
      hemiIntensity: 0.85,
      rimColor: "#ffb58a",
      rimIntensity: 0.85,
      envIntensity: 0.78,
      fogColor: "#2a3656",
      fogNear: 22,
      fogFar: 90,
      backgroundColor: "#1d2846",
    },
  },
  night: {
    id: "night",
    label: "Night",
    shortLabel: "Night",
    sunAzimuth: 215,
    sunElevation: -10,
    exposure: 1.25,
    swatchTop: "#040812",
    swatchBottom: "#14223d",
    isStudio: false,
    dome: {
      sunIntensity: 14,
      sunAngularRadius: 0.012,
      sunDiskIntensity: 0,
      turbidity: 0.8,
      rayleigh: 1.0,
      mie: 0.6,
      mieG: 0.75,
      domeExposure: 0.92,
      groundAlbedo: "#101522",
      ambientLift: "#050b18",
      starIntensity: 1.25,
      moonIntensity: 1.35,
    },
    lighting: {
      keyColor: "#b8d4ff",
      keyIntensity: 1.45,
      hemiSky: "#385080",
      hemiGround: "#101420",
      hemiIntensity: 0.72,
      rimColor: "#7aa8e8",
      rimIntensity: 0.95,
      envIntensity: 0.62,
      fogColor: "#0e1526",
      fogNear: 22,
      fogFar: 88,
      backgroundColor: "#090f1d",
    },
  },
  studio: {
    id: "studio",
    label: "Studio",
    shortLabel: "Studio",
    sunAzimuth: 41,
    sunElevation: 45,
    exposure: 1.05,
    swatchTop: "#242220",
    swatchBottom: "#100f0f",
    isStudio: true,
    dome: {
      sunIntensity: 0,
      sunAngularRadius: 0.012,
      sunDiskIntensity: 0,
      turbidity: 1,
      rayleigh: 1,
      mie: 1,
      mieG: 0.78,
      domeExposure: 0,
      groundAlbedo: "#141312",
      ambientLift: "#141312",
      starIntensity: 0,
      moonIntensity: 0,
    },
    lighting: {
      keyColor: "#fff1dc",
      keyIntensity: 2.6,
      hemiSky: "#c8d8e8",
      hemiGround: "#262321",
      hemiIntensity: 0.65,
      rimColor: "#5ab8b0",
      rimIntensity: 1.05,
      envIntensity: 0.72,
      fogColor: "#141312",
      fogNear: 16,
      fogFar: 44,
      backgroundColor: "#141312",
    },
  },
};

export const SKY_PRESET_LIST: readonly SkyPresetMeta[] = SKY_PRESET_IDS.map((id) => SKY_PRESETS[id]);

const DEG2RAD = Math.PI / 180;
export const MAX_PMREM_CACHE = 12;

const smoothstep = (e0: number, e1: number, x: number): number => {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const u = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return u * u * (3 - 2 * u);
};

export const isSkyPresetId = (value: unknown): value is SkyPresetId =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(SKY_PRESETS, value);

export const normalizeSunAzimuth = (deg: number): number => {
  if (!Number.isFinite(deg)) return SKY_PRESETS[DEFAULT_SKY_PRESET].sunAzimuth;
  const wrapped = ((deg % 360) + 360) % 360;
  return Math.round(wrapped * 10) / 10;
};

export const clampSunElevation = (deg: number): number => {
  if (!Number.isFinite(deg)) return SKY_PRESETS[DEFAULT_SKY_PRESET].sunElevation;
  const clamped = THREE.MathUtils.clamp(deg, SUN_ELEVATION_RANGE.min, SUN_ELEVATION_RANGE.max);
  return Math.round(clamped * 10) / 10;
};

export const clampExposure = (ev: number): number => {
  if (!Number.isFinite(ev)) return SKY_PRESETS[DEFAULT_SKY_PRESET].exposure;
  const clamped = THREE.MathUtils.clamp(ev, EXPOSURE_RANGE.min, EXPOSURE_RANGE.max);
  return Math.round(clamped * 100) / 100;
};

export const defaultSkyStateForPreset = (preset: SkyPresetId = DEFAULT_SKY_PRESET): SkyState => {
  const meta = SKY_PRESETS[isSkyPresetId(preset) ? preset : DEFAULT_SKY_PRESET];
  return {
    skyPreset: meta.id,
    sunAzimuth: meta.sunAzimuth,
    sunElevation: meta.sunElevation,
    exposure: meta.exposure,
  };
};

export const resolveSkyState = (partial?: Partial<SkyState> | null): SkyState => {
  const presetId: SkyPresetId =
    partial && isSkyPresetId(partial.skyPreset) ? partial.skyPreset : DEFAULT_SKY_PRESET;
  const base = defaultSkyStateForPreset(presetId);
  return {
    skyPreset: presetId,
    sunAzimuth:
      typeof partial?.sunAzimuth === "number" && Number.isFinite(partial.sunAzimuth)
        ? normalizeSunAzimuth(partial.sunAzimuth)
        : base.sunAzimuth,
    sunElevation:
      typeof partial?.sunElevation === "number" && Number.isFinite(partial.sunElevation)
        ? clampSunElevation(partial.sunElevation)
        : base.sunElevation,
    exposure:
      typeof partial?.exposure === "number" && Number.isFinite(partial.exposure)
        ? clampExposure(partial.exposure)
        : base.exposure,
  };
};

export const loadSkyState = (): SkyState => {
  if (typeof localStorage === "undefined") return defaultSkyStateForPreset();
  try {
    const raw = localStorage.getItem(SKY_STORAGE_KEY);
    if (!raw) return defaultSkyStateForPreset();
    const parsed = JSON.parse(raw) as Partial<SkyState> | null;
    if (!parsed || typeof parsed !== "object") return defaultSkyStateForPreset();
    return resolveSkyState(parsed);
  } catch {
    return defaultSkyStateForPreset();
  }
};

export const saveSkyState = (sky: SkyState): void => {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      SKY_STORAGE_KEY,
      JSON.stringify({
        skyPreset: sky.skyPreset,
        sunAzimuth: sky.sunAzimuth,
        sunElevation: sky.sunElevation,
        exposure: sky.exposure,
      }),
    );
  } catch {
  }
};

export const resolveInitialSkyState = (urlPartial?: Partial<SkyState> | null): SkyState => {
  const hasUrlPreset = Boolean(urlPartial && isSkyPresetId(urlPartial.skyPreset));
  const hasUrlAz = typeof urlPartial?.sunAzimuth === "number" && Number.isFinite(urlPartial.sunAzimuth);
  const hasUrlEl =
    typeof urlPartial?.sunElevation === "number" && Number.isFinite(urlPartial.sunElevation);
  const hasUrlExp = typeof urlPartial?.exposure === "number" && Number.isFinite(urlPartial.exposure);

  if (hasUrlPreset) {
    const base = defaultSkyStateForPreset(urlPartial!.skyPreset!);
    return {
      skyPreset: base.skyPreset,
      sunAzimuth: hasUrlAz ? normalizeSunAzimuth(urlPartial!.sunAzimuth!) : base.sunAzimuth,
      sunElevation: hasUrlEl ? clampSunElevation(urlPartial!.sunElevation!) : base.sunElevation,
      exposure: hasUrlExp ? clampExposure(urlPartial!.exposure!) : base.exposure,
    };
  }

  const stored = loadSkyState();
  return {
    skyPreset: stored.skyPreset,
    sunAzimuth: hasUrlAz ? normalizeSunAzimuth(urlPartial!.sunAzimuth!) : stored.sunAzimuth,
    sunElevation: hasUrlEl ? clampSunElevation(urlPartial!.sunElevation!) : stored.sunElevation,
    exposure: hasUrlExp ? clampExposure(urlPartial!.exposure!) : stored.exposure,
  };
};

export function sunDirectionFromAngles(
  azimuthDeg: number,
  elevationDeg: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const az = azimuthDeg * DEG2RAD;
  const el = THREE.MathUtils.clamp(elevationDeg, -89.9, 89.9) * DEG2RAD;
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
}

export const kelvinToLinearColor = (kelvin: number, out = new THREE.Color()): THREE.Color => {
  const temp = THREE.MathUtils.clamp(kelvin, 1800, 12000) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  return out.setRGB(
    THREE.MathUtils.clamp(r / 255, 0, 1),
    THREE.MathUtils.clamp(g / 255, 0, 1),
    THREE.MathUtils.clamp(b / 255, 0, 1),
    THREE.SRGBColorSpace,
  );
};

export interface EvaluatedSkyLighting {
  readonly isStudio: boolean;
  readonly dominantLight: "sun" | "moon";
  readonly sunDir: THREE.Vector3;
  readonly moonDir: THREE.Vector3;
  readonly keyDir: THREE.Vector3;
  readonly rimDir: THREE.Vector3;
  readonly keyColor: THREE.Color;
  readonly keyIntensity: number;
  readonly hemiSky: THREE.Color;
  readonly hemiGround: THREE.Color;
  readonly hemiIntensity: number;
  readonly rimColor: THREE.Color;
  readonly rimIntensity: number;
  readonly envIntensity: number;
  readonly fogColor: THREE.Color;
  readonly fogNear: number;
  readonly fogFar: number;
  readonly backgroundColor: THREE.Color;
  readonly exposure: number;
  readonly dome: {
    readonly sunIntensity: number;
    readonly sunAngularRadius: number;
    readonly sunDiskIntensity: number;
    readonly turbidity: number;
    readonly rayleigh: number;
    readonly mie: number;
    readonly mieG: number;
    readonly domeExposure: number;
    readonly groundAlbedo: THREE.Color;
    readonly ambientLift: THREE.Color;
    readonly starIntensity: number;
    readonly moonIntensity: number;
  };
}

const C_MOON_KEY = new THREE.Color("#b8d4ff");
const C_HEMI_SKY_NIGHT = new THREE.Color("#385080");
const C_HEMI_SKY_TWILIGHT = new THREE.Color("#5676b8");
const C_HEMI_SKY_GOLDEN = new THREE.Color("#7ea0cc");
const C_HEMI_SKY_DAY = new THREE.Color("#a2cbf4");

const C_HEMI_GND_NIGHT = new THREE.Color("#101420");
const C_HEMI_GND_GOLDEN = new THREE.Color("#543c2c");
const C_HEMI_GND_DAY = new THREE.Color("#5c564a");

const C_RIM_NIGHT = new THREE.Color("#7aa8e8");
const C_RIM_TWILIGHT = new THREE.Color("#ffb58a");
const C_RIM_GOLDEN = new THREE.Color("#99b8e6");
const C_RIM_DAY = new THREE.Color("#cee4ff");

const C_FOG_NIGHT = new THREE.Color("#0e1526");
const C_FOG_TWILIGHT = new THREE.Color("#2a3656");
const C_FOG_SUNSET = new THREE.Color("#cf8363");
const C_FOG_DAY = new THREE.Color("#cbe0f0");

const C_BG_NIGHT = new THREE.Color("#090f1d");
const C_BG_TWILIGHT = new THREE.Color("#1d2846");
const C_BG_SUNSET = new THREE.Color("#765864");
const C_BG_DAY = new THREE.Color("#679ed6");

const C_ALBEDO_NIGHT = new THREE.Color("#101522");
const C_ALBEDO_SUNSET = new THREE.Color("#584336");
const C_ALBEDO_DAY = new THREE.Color("#726e64");

const C_LIFT_NIGHT = new THREE.Color("#050b18");
const C_LIFT_TWILIGHT = new THREE.Color("#141c38");
const C_LIFT_SUNSET = new THREE.Color("#1a1116");
const C_LIFT_DAY = new THREE.Color("#0a1424");

export function evaluateSkyLighting(state: SkyState): EvaluatedSkyLighting {
  const preset = SKY_PRESETS[isSkyPresetId(state.skyPreset) ? state.skyPreset : DEFAULT_SKY_PRESET];
  const az = normalizeSunAzimuth(state.sunAzimuth);
  const el = clampSunElevation(state.sunElevation);
  const exposure = clampExposure(state.exposure);

  const sunDir = sunDirectionFromAngles(az, el, new THREE.Vector3());
  const moonAz = (az + 180) % 360;
  const moonEl = THREE.MathUtils.clamp(28 + Math.max(0, -el) * 2.2, 24, 56);
  const moonDir = sunDirectionFromAngles(moonAz, moonEl, new THREE.Vector3());

  if (preset.isStudio) {
    const studioKeyEl = Math.max(el, 8);
    const keyDir = sunDirectionFromAngles(az, studioKeyEl, new THREE.Vector3());
    const rimDir = sunDirectionFromAngles((az + 180) % 360, 28, new THREE.Vector3());
    return {
      isStudio: true,
      dominantLight: "sun",
      sunDir,
      moonDir,
      keyDir,
      rimDir,
      keyColor: new THREE.Color(preset.lighting.keyColor),
      keyIntensity: preset.lighting.keyIntensity,
      hemiSky: new THREE.Color(preset.lighting.hemiSky),
      hemiGround: new THREE.Color(preset.lighting.hemiGround),
      hemiIntensity: preset.lighting.hemiIntensity,
      rimColor: new THREE.Color(preset.lighting.rimColor),
      rimIntensity: preset.lighting.rimIntensity,
      envIntensity: preset.lighting.envIntensity,
      fogColor: new THREE.Color(preset.lighting.fogColor),
      fogNear: preset.lighting.fogNear,
      fogFar: preset.lighting.fogFar,
      backgroundColor: new THREE.Color(preset.lighting.backgroundColor),
      exposure,
      dome: {
        sunIntensity: 0,
        sunAngularRadius: preset.dome.sunAngularRadius,
        sunDiskIntensity: 0,
        turbidity: 1,
        rayleigh: 1,
        mie: 1,
        mieG: 0.78,
        domeExposure: 0,
        groundAlbedo: new THREE.Color(preset.dome.groundAlbedo),
        ambientLift: new THREE.Color(preset.dome.ambientLift),
        starIntensity: 0,
        moonIntensity: 0,
      },
    };
  }

  const elDrift = smoothstep(0, 14, Math.abs(el - preset.sunElevation));
  const useMoon = el <= -1;
  const dominantLight: "sun" | "moon" = useMoon ? "moon" : "sun";
  const keyDir = useMoon
    ? moonDir.clone()
    : sunDirectionFromAngles(az, Math.max(el, 5), new THREE.Vector3());
  const rimAz = useMoon ? az : (az + 180) % 360;
  const rimDir = sunDirectionFromAngles(rimAz, 24, new THREE.Vector3());

  const dayT = smoothstep(2, 34, el);
  const noonT = smoothstep(38, 72, el);
  const sunsetT = smoothstep(-2, 5, el) * (1 - smoothstep(10, 28, el));
  const twilightT = smoothstep(-8, -3, el) * (1 - smoothstep(-1, 5, el));
  const nightT = 1 - smoothstep(-8, 1, el);

  const solarKelvin = 2000 + smoothstep(0, 14, el) * 2400 + smoothstep(14, 58, el) * 1400;
  const contKeyColor = kelvinToLinearColor(solarKelvin, new THREE.Color()).lerp(
    C_MOON_KEY,
    smoothstep(1, -4, el),
  );
  const contKeyIntensity = THREE.MathUtils.lerp(
    1.45,
    2.45 + dayT * 0.7 + noonT * 0.45,
    smoothstep(-2, 6, el),
  );

  const contHemiSky = C_HEMI_SKY_NIGHT.clone()
    .lerp(C_HEMI_SKY_TWILIGHT, smoothstep(-9, -3, el))
    .lerp(C_HEMI_SKY_GOLDEN, sunsetT)
    .lerp(C_HEMI_SKY_DAY, dayT);
  const contHemiGround = C_HEMI_GND_NIGHT.clone()
    .lerp(C_HEMI_GND_GOLDEN, smoothstep(-6, 8, el))
    .lerp(C_HEMI_GND_DAY, dayT);
  const contHemiIntensity = 0.72 + twilightT * 0.12 + dayT * 0.24 + noonT * 0.1;

  const contRimColor = C_RIM_NIGHT.clone()
    .lerp(C_RIM_TWILIGHT, twilightT)
    .lerp(C_RIM_GOLDEN, sunsetT)
    .lerp(C_RIM_DAY, dayT);
  const contRimIntensity = 0.92 - dayT * 0.2 - noonT * 0.12;

  const contEnvIntensity = 0.62 + twilightT * 0.16 + sunsetT * 0.24 + dayT * 0.34 + noonT * 0.08;

  const contFogColor = C_FOG_NIGHT.clone()
    .lerp(C_FOG_TWILIGHT, smoothstep(-9, -3, el))
    .lerp(C_FOG_SUNSET, sunsetT)
    .lerp(C_FOG_DAY, dayT);
  const contFogNear = 22 + dayT * 6 + noonT * 4;
  const contFogFar = 88 + dayT * 27 + noonT * 15;

  const contBgColor = C_BG_NIGHT.clone()
    .lerp(C_BG_TWILIGHT, smoothstep(-9, -3, el))
    .lerp(C_BG_SUNSET, sunsetT)
    .lerp(C_BG_DAY, dayT);

  const contSunIntensity = 14 + smoothstep(-8, 6, el) * 8;
  const contSunDisk = smoothstep(-2, 6, el) * (11 + dayT * 5);
  const contTurbidity = 0.9 + sunsetT * 1.15 - noonT * 0.15;
  const contRayleigh = 1.0 + (sunsetT + twilightT) * 0.18;
  const contMie = 0.75 + sunsetT * 0.95;
  const contMieG = 0.76 + sunsetT * 0.08;
  const contDomeExposure = 0.92 - smoothstep(-8, 12, el) * 0.34 - noonT * 0.08;
  const contAlbedo = C_ALBEDO_NIGHT.clone()
    .lerp(C_ALBEDO_SUNSET, smoothstep(-6, 8, el))
    .lerp(C_ALBEDO_DAY, dayT);
  const contLift = C_LIFT_NIGHT.clone()
    .lerp(C_LIFT_TWILIGHT, twilightT)
    .lerp(C_LIFT_SUNSET, sunsetT)
    .lerp(C_LIFT_DAY, dayT);
  const contStars = smoothstep(3, -8, el) * 1.25;
  const contMoon = smoothstep(1, -6, el) * 1.35 * (0.4 + 0.6 * nightT);

  const presetKeyColor = new THREE.Color(preset.lighting.keyColor);
  const presetHemiSky = new THREE.Color(preset.lighting.hemiSky);
  const presetHemiGround = new THREE.Color(preset.lighting.hemiGround);
  const presetRimColor = new THREE.Color(preset.lighting.rimColor);
  const presetFogColor = new THREE.Color(preset.lighting.fogColor);
  const presetBgColor = new THREE.Color(preset.lighting.backgroundColor);
  const presetAlbedo = new THREE.Color(preset.dome.groundAlbedo);
  const presetLift = new THREE.Color(preset.dome.ambientLift);

  return {
    isStudio: false,
    dominantLight,
    sunDir,
    moonDir,
    keyDir,
    rimDir,
    keyColor: presetKeyColor.lerp(contKeyColor, elDrift),
    keyIntensity: THREE.MathUtils.lerp(preset.lighting.keyIntensity, contKeyIntensity, elDrift),
    hemiSky: presetHemiSky.lerp(contHemiSky, elDrift),
    hemiGround: presetHemiGround.lerp(contHemiGround, elDrift),
    hemiIntensity: THREE.MathUtils.lerp(preset.lighting.hemiIntensity, contHemiIntensity, elDrift),
    rimColor: presetRimColor.lerp(contRimColor, elDrift),
    rimIntensity: THREE.MathUtils.lerp(preset.lighting.rimIntensity, contRimIntensity, elDrift),
    envIntensity: THREE.MathUtils.lerp(preset.lighting.envIntensity, contEnvIntensity, elDrift),
    fogColor: presetFogColor.lerp(contFogColor, elDrift),
    fogNear: THREE.MathUtils.lerp(preset.lighting.fogNear, contFogNear, elDrift),
    fogFar: THREE.MathUtils.lerp(preset.lighting.fogFar, contFogFar, elDrift),
    backgroundColor: presetBgColor.lerp(contBgColor, elDrift),
    exposure,
    dome: {
      sunIntensity: THREE.MathUtils.lerp(preset.dome.sunIntensity, contSunIntensity, elDrift),
      sunAngularRadius: preset.dome.sunAngularRadius,
      sunDiskIntensity: THREE.MathUtils.lerp(preset.dome.sunDiskIntensity, contSunDisk, elDrift),
      turbidity: THREE.MathUtils.lerp(preset.dome.turbidity, contTurbidity, elDrift),
      rayleigh: THREE.MathUtils.lerp(preset.dome.rayleigh, contRayleigh, elDrift),
      mie: THREE.MathUtils.lerp(preset.dome.mie, contMie, elDrift),
      mieG: THREE.MathUtils.lerp(preset.dome.mieG, contMieG, elDrift),
      domeExposure: THREE.MathUtils.lerp(preset.dome.domeExposure, contDomeExposure, elDrift),
      groundAlbedo: presetAlbedo.lerp(contAlbedo, elDrift),
      ambientLift: presetLift.lerp(contLift, elDrift),
      starIntensity: THREE.MathUtils.lerp(preset.dome.starIntensity, contStars, elDrift),
      moonIntensity: THREE.MathUtils.lerp(preset.dome.moonIntensity, contMoon, elDrift),
    },
  };
}

export const SKY_DOME_VERT = `
out vec3 vDir;
void main() {
  vDir = normalize(position);
  mat4 rotView = mat4(mat3(viewMatrix));
  vec4 p = projectionMatrix * rotView * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;

export const SKY_DOME_FRAG = `
const float PI = 3.14159265359;
const float ATMOSPHERE_GROUND_KM = 6360.0;
const float ATMOSPHERE_TOP_KM = 6460.0;

uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uSunIntensity;
uniform float uSunAngularRadius;
uniform float uSunDiskIntensity;
uniform float uTurbidity;
uniform float uRayleigh;
uniform float uMie;
uniform float uMieG;
uniform float uExposure;
uniform vec3 uGroundAlbedo;
uniform vec3 uAmbientLift;
uniform float uStarIntensity;
uniform float uMoonIntensity;

in vec3 vDir;
out vec4 fragColor;

uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

vec3 uintToUnit(uvec3 h) { return vec3(h >> 8u) * (1.0 / 16777216.0); }

vec3 hash33(vec3 p) {
  return uintToUnit(pcg3d(uvec3(ivec3(floor(p)))));
}

vec2 iSphere(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  vec3 qc = oc - b * rd;
  float h = r * r - dot(qc, qc);
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

float phaseRayleigh(float mu) {
  return 3.0 / (16.0 * PI) * (1.0 + mu * mu);
}

float phaseCornetteShanks(float mu, float g) {
  float g2 = g * g;
  return 3.0 / (8.0 * PI) * (1.0 - g2) * (1.0 + mu * mu)
       / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-6), 1.5));
}

void volumeStep(inout vec3 radiance, inout vec3 transmittance, vec3 sigmaT, vec3 inScatter, float ds) {
  vec3 tau = sigmaT * ds;
  vec3 stepT = exp(-tau);
  vec3 x = min(tau, vec3(0.05));
  vec3 thin = 1.0 + x * (x * (1.0 / 6.0 - x / 24.0) - 0.5);
  vec3 weight = mix(thin, (1.0 - stepT) / max(tau, vec3(0.05)), step(vec3(0.05), tau));
  radiance += transmittance * inScatter * (ds * weight);
  transmittance *= stepT;
}

vec3 atmosphereDensity(float h) {
  float alt = max(h, 0.0);
  return vec3(exp(-alt / 8.0), exp(-alt / 1.2), max(0.0, 1.0 - abs(alt - 25.0) / 15.0));
}

vec3 atmosphereExtinction(vec3 density, float rayleighScale, float mieScale) {
  const vec3 rayleigh = vec3(5.802, 13.558, 33.1) * 1e-3;
  const float mie = (3.996 + 4.40) * 1e-3;
  const vec3 ozone = vec3(0.650, 1.881, 0.085) * 1e-3;
  return rayleigh * rayleighScale * density.x + mie * mieScale * density.y + ozone * density.z;
}

vec3 sunTransmittance(vec3 dir, float rayleighScale, float mieScale) {
  vec3 ro = vec3(0.0, ATMOSPHERE_GROUND_KM + 0.05, 0.0);
  if (iSphere(ro, dir, vec3(0.0), ATMOSPHERE_GROUND_KM).x > 0.0) return vec3(0.0);
  float tl = iSphere(ro, dir, vec3(0.0), ATMOSPHERE_TOP_KM).y;
  if (tl <= 0.0) return vec3(0.0);
  vec3 depth = vec3(0.0);
  float dl = tl / 8.0;
  for (int i = 0; i < 8; i++) {
    vec3 q = ro + dir * ((float(i) + 0.5) * dl);
    depth += atmosphereExtinction(atmosphereDensity(length(q) - ATMOSPHERE_GROUND_KM), rayleighScale, mieScale) * dl;
  }
  return exp(-depth);
}

vec3 atmosphereSky(vec3 rd, vec3 sunDir, float sunIntensity, float rayleighScale, float mieScale, float mieG) {
  const vec3 rayleighScatter = vec3(5.802, 13.558, 33.1) * 1e-3;
  const float mieScatter = 3.996e-3;
  vec3 ro = vec3(0.0, ATMOSPHERE_GROUND_KM + 0.05, 0.0);
  vec2 top = iSphere(ro, rd, vec3(0.0), ATMOSPHERE_TOP_KM);
  if (top.y <= 0.0) return vec3(0.0);
  vec2 ground = iSphere(ro, rd, vec3(0.0), ATMOSPHERE_GROUND_KM);
  float tStart = max(top.x, 0.0);
  float tEnd = (ground.x > 0.0) ? ground.x : top.y;
  float mu = dot(rd, sunDir);
  float pR = phaseRayleigh(mu);
  float pM = phaseCornetteShanks(mu, mieG);
  const int VIEW_STEPS = 12;
  const int LIGHT_STEPS = 6;
  float dt = (tEnd - tStart) / float(VIEW_STEPS);
  vec3 radiance = vec3(0.0);
  vec3 transmittance = vec3(1.0);
  for (int i = 0; i < VIEW_STEPS; i++) {
    vec3 p = ro + rd * (tStart + (float(i) + 0.5) * dt);
    vec3 dens = atmosphereDensity(length(p) - ATMOSPHERE_GROUND_KM);
    vec3 sunT = vec3(0.0);
    if (iSphere(p, sunDir, vec3(0.0), ATMOSPHERE_GROUND_KM).x < 0.0) {
      float tl = iSphere(p, sunDir, vec3(0.0), ATMOSPHERE_TOP_KM).y;
      float dl = tl / float(LIGHT_STEPS);
      vec3 depth = vec3(0.0);
      for (int j = 0; j < LIGHT_STEPS; j++) {
        vec3 q = p + sunDir * ((float(j) + 0.5) * dl);
        depth += atmosphereExtinction(atmosphereDensity(length(q) - ATMOSPHERE_GROUND_KM), rayleighScale, mieScale) * dl;
      }
      sunT = exp(-depth);
    }
    vec3 scatter = sunT * (rayleighScatter * rayleighScale * dens.x * pR + mieScatter * mieScale * dens.y * pM) * sunIntensity;
    volumeStep(radiance, transmittance, atmosphereExtinction(dens, rayleighScale, mieScale), scatter, dt);
  }
  return radiance;
}

vec3 sunDisk(vec3 rd, vec3 sunDir, float angularRadius, float pixelAngle) {
  float ang = acos(clamp(dot(rd, sunDir), -1.0, 1.0));
  float edge = 1.0 - smoothstep(max(angularRadius - pixelAngle, 0.0), angularRadius + pixelAngle, ang);
  float r = clamp(ang / max(angularRadius, 1e-5), 0.0, 1.0);
  float muLimb = sqrt(max(1.0 - r * r, 0.0));
  vec3 limb = pow(vec3(max(muLimb, 1e-5)), vec3(0.397, 0.503, 0.652));
  return edge * limb;
}

vec3 moonDisk(vec3 rd, vec3 moonDir, float pixelAngle) {
  float cosAng = clamp(dot(rd, moonDir), -1.0, 1.0);
  float ang = acos(cosAng);
  float radius = 0.022;
  float edge = 1.0 - smoothstep(max(radius - pixelAngle, 0.0), radius + pixelAngle, ang);
  vec3 halo = vec3(0.58, 0.72, 1.0) * (0.09 * pow(max(cosAng, 0.0), 48.0) + 0.28 * pow(max(cosAng, 0.0), 420.0));
  vec3 disk = vec3(0.92, 0.96, 1.0) * edge * 2.2;
  return disk + halo;
}

vec3 pcgStarfield(vec3 rd, float pixelAngle) {
  float gridScale = 190.0;
  vec3 p = rd * gridScale;
  vec3 cell = floor(p);
  vec3 f = fract(p);
  vec3 h = hash33(cell);
  if (h.x < 0.991) return vec3(0.0);
  vec3 center = 0.2 + 0.6 * hash33(cell + vec3(19.0, 7.0, 31.0));
  float dist = length(f - center);
  float radius = clamp(pixelAngle * gridScale * 0.85, 0.06, 0.28);
  float star = 1.0 - smoothstep(0.0, radius, dist);
  float mag = pow(max((h.x - 0.991) / 0.009, 1e-5), 2.1) * 3.6;
  vec3 tint = mix(vec3(0.74, 0.85, 1.0), vec3(1.0, 0.86, 0.68), h.y);
  return tint * star * star * mag * smoothstep(0.02, 0.22, rd.y);
}

void main() {
  vec3 d = normalize(vDir);
  float pixelAngle = max(length(fwidth(d)), 1e-4);
  vec3 sunDir = normalize(uSunDir);
  vec3 moonDir = normalize(uMoonDir);
  float mieScale = max(uMie * uTurbidity, 0.0);
  float rayleighScale = max(uRayleigh, 0.0);

  vec3 sunT = sunTransmittance(sunDir, rayleighScale, mieScale);
  vec3 sky = vec3(0.0);

  if (d.y > -0.06) {
    vec3 sampleDir = normalize(vec3(d.x, max(d.y, 0.002), d.z));
    sky = atmosphereSky(sampleDir, sunDir, uSunIntensity, rayleighScale, mieScale, uMieG);
    float horizonGlow = pow(max(1.0 - clamp(sampleDir.y, 0.0, 1.0), 1e-5), 3.0);
    sky += uAmbientLift * (0.45 + 0.55 * horizonGlow);

    float aboveHorizon = smoothstep(-0.015, 0.015, d.y);
    vec3 disk = sunDisk(d, sunDir, uSunAngularRadius, pixelAngle) * sunT * uSunDiskIntensity;
    sky += disk * aboveHorizon;

    if (uMoonIntensity > 0.001 && d.y > -0.02) {
      sky += moonDisk(d, moonDir, pixelAngle) * uMoonIntensity * aboveHorizon;
    }

    if (uStarIntensity > 0.001 && d.y > 0.0) {
      float dayMask = 1.0 - smoothstep(0.05, 0.35, dot(sky, vec3(0.2126, 0.7152, 0.0722)));
      sky += pcgStarfield(d, pixelAngle) * uStarIntensity * dayMask;
    }
  }

  if (d.y < 0.0) {
    vec3 skyBounce = atmosphereSky(normalize(vec3(d.x, 0.25, d.z)), sunDir, uSunIntensity, rayleighScale, mieScale, uMieG);
    vec3 directSun = sunT * max(sunDir.y, 0.0) * (uSunIntensity * 0.14);
    vec3 groundIrradiance = directSun + skyBounce * 0.65 + uAmbientLift * 1.4;
    vec3 groundLit = uGroundAlbedo * groundIrradiance;
    float groundMix = smoothstep(0.0, 0.06, -d.y);
    sky = mix(sky, groundLit, groundMix);
  }

  vec3 outCol = max(sky * uExposure, vec3(0.0));
#ifdef TONE_MAPPING
  outCol = toneMapping(outCol);
#endif
  fragColor = linearToOutputTexel(vec4(outCol, 1.0));
}
`;

export interface SkyDomeUniforms {
  uSunDir: { value: THREE.Vector3 };
  uMoonDir: { value: THREE.Vector3 };
  uSunIntensity: { value: number };
  uSunAngularRadius: { value: number };
  uSunDiskIntensity: { value: number };
  uTurbidity: { value: number };
  uRayleigh: { value: number };
  uMie: { value: number };
  uMieG: { value: number };
  uExposure: { value: number };
  uGroundAlbedo: { value: THREE.Color };
  uAmbientLift: { value: THREE.Color };
  uStarIntensity: { value: number };
  uMoonIntensity: { value: number };
}

function createSkyDomeMesh(radius = 10, name = "camera-lab-sky-dome"): {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  uniforms: SkyDomeUniforms;
} {
  const uniforms: SkyDomeUniforms = {
    uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.5, 0.6, -0.6).normalize() },
    uSunIntensity: { value: 21 },
    uSunAngularRadius: { value: 0.013 },
    uSunDiskIntensity: { value: 14 },
    uTurbidity: { value: 1.0 },
    uRayleigh: { value: 1.05 },
    uMie: { value: 0.9 },
    uMieG: { value: 0.78 },
    uExposure: { value: 0.56 },
    uGroundAlbedo: { value: new THREE.Color("#6e6a60") },
    uAmbientLift: { value: new THREE.Color("#0c1626") },
    uStarIntensity: { value: 0 },
    uMoonIntensity: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    name: `${name}-mat`,
    glslVersion: THREE.GLSL3,
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    fog: false,
    toneMapped: true,
    vertexShader: SKY_DOME_VERT,
    fragmentShader: SKY_DOME_FRAG,
  });

  const geometry = new THREE.SphereGeometry(radius, 48, 24);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 10000;
  return { mesh, uniforms };
}

function syncUniforms(uniforms: SkyDomeUniforms, evaluated: EvaluatedSkyLighting): void {
  uniforms.uSunDir.value.copy(evaluated.sunDir);
  uniforms.uMoonDir.value.copy(evaluated.moonDir);
  uniforms.uSunIntensity.value = evaluated.dome.sunIntensity;
  uniforms.uSunAngularRadius.value = evaluated.dome.sunAngularRadius;
  uniforms.uSunDiskIntensity.value = evaluated.dome.sunDiskIntensity;
  uniforms.uTurbidity.value = evaluated.dome.turbidity;
  uniforms.uRayleigh.value = evaluated.dome.rayleigh;
  uniforms.uMie.value = evaluated.dome.mie;
  uniforms.uMieG.value = evaluated.dome.mieG;
  uniforms.uExposure.value = evaluated.dome.domeExposure;
  uniforms.uGroundAlbedo.value.copy(evaluated.dome.groundAlbedo);
  uniforms.uAmbientLift.value.copy(evaluated.dome.ambientLift);
  uniforms.uStarIntensity.value = evaluated.dome.starIntensity;
  uniforms.uMoonIntensity.value = evaluated.dome.moonIntensity;
}

export const pmremCacheKeyForSky = (state: SkyState): string => {
  if (state.skyPreset === "studio") return "studio";
  const qAz = Math.round(normalizeSunAzimuth(state.sunAzimuth) / 30) * 30;
  const qEl = Math.round(clampSunElevation(state.sunElevation) / 8) * 8;
  return `${state.skyPreset}:${qAz % 360}:${qEl}`;
};

export type SkyEnvironmentBaker = (
  key: string,
  evaluated: EvaluatedSkyLighting,
) => THREE.WebGLRenderTarget | null;

export interface SkyRigOptions {
  bakeEnvironment?: SkyEnvironmentBaker;
}

export class SkyRig {
  readonly domeMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly uniforms: SkyDomeUniforms;
  private readonly renderer: THREE.WebGLRenderer | null;
  private readonly scene: THREE.Scene;
  private readonly customBaker: SkyEnvironmentBaker | null;
  private readonly pmremCache = new Map<string, THREE.WebGLRenderTarget>();
  private pmremGen: THREE.PMREMGenerator | null = null;
  private activeEnvKey: string | null = null;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer | null,
    scene: THREE.Scene,
    opts?: SkyRigOptions,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.customBaker = opts?.bakeEnvironment ?? null;
    const { mesh, uniforms } = createSkyDomeMesh(10, "camera-lab-sky-dome");
    this.domeMesh = mesh;
    this.uniforms = uniforms;
    this.scene.add(this.domeMesh);
  }

  getCacheSize(): number {
    return this.pmremCache.size;
  }

  private ensurePmremGenerator(): THREE.PMREMGenerator | null {
    if (!this.renderer || this.disposed) return null;
    if (!this.pmremGen) {
      this.pmremGen = new THREE.PMREMGenerator(this.renderer);
    }
    return this.pmremGen;
  }

  private getOrBakeEnvironment(
    key: string,
    evaluated: EvaluatedSkyLighting,
  ): THREE.Texture | null {
    if (this.disposed || (!this.renderer && !this.customBaker)) return null;

    const existing = this.pmremCache.get(key);
    if (existing) {
      this.pmremCache.delete(key);
      this.pmremCache.set(key, existing);
      return existing.texture;
    }

    let target: THREE.WebGLRenderTarget | null = null;
    if (this.customBaker) {
      target = this.customBaker(key, evaluated);
    } else {
      const pmrem = this.ensurePmremGenerator();
      if (!pmrem) return null;
      if (evaluated.isStudio) {
        const room = new RoomEnvironment();
        try {
          target = pmrem.fromScene(room, 0.04);
        } finally {
          room.dispose();
        }
      } else {
        const envScene = new THREE.Scene();
        const envDome = createSkyDomeMesh(10, "camera-lab-sky-ibl-dome");
        syncUniforms(envDome.uniforms, evaluated);
        envDome.uniforms.uStarIntensity.value = 0;
        envDome.uniforms.uSunDiskIntensity.value = Math.min(evaluated.dome.sunDiskIntensity, 8);
        envScene.add(envDome.mesh);
        try {
          target = pmrem.fromScene(envScene, 0.02, 0.1, 100, { size: 128 });
        } finally {
          envDome.mesh.geometry.dispose();
          envDome.mesh.material.dispose();
        }
      }
    }

    if (!target) return null;

    while (this.pmremCache.size >= MAX_PMREM_CACHE) {
      const oldestKey = this.pmremCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.pmremCache.get(oldestKey);
      this.pmremCache.delete(oldestKey);
      oldest?.dispose();
    }

    this.pmremCache.set(key, target);
    return target.texture;
  }

  invalidateEnvironment(): void {
    this.scene.environment = null;
    for (const target of this.pmremCache.values()) {
      target.dispose();
    }
    this.pmremCache.clear();
    this.pmremGen?.dispose();
    this.pmremGen = null;
    this.activeEnvKey = null;
  }

  apply(state: SkyState): EvaluatedSkyLighting {
    const evaluated = evaluateSkyLighting(state);
    this.domeMesh.visible = !evaluated.isStudio;
    if (!evaluated.isStudio) {
      syncUniforms(this.uniforms, evaluated);
    }

    const envKey = pmremCacheKeyForSky(state);
    if (envKey !== this.activeEnvKey) {
      const envTex = this.getOrBakeEnvironment(envKey, evaluated);
      if (envTex) {
        this.scene.environment = envTex;
        this.activeEnvKey = envKey;
      }
    }
    this.scene.environmentIntensity = evaluated.envIntensity;

    return evaluated;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidateEnvironment();
    this.domeMesh.removeFromParent();
    this.domeMesh.geometry.dispose();
    this.domeMesh.material.dispose();
  }
}

export function serializeSkyManifest() {
  return {
    version: 1,
    defaultPreset: DEFAULT_SKY_PRESET,
    ranges: {
      sunAzimuth: SUN_AZIMUTH_RANGE,
      sunElevation: SUN_ELEVATION_RANGE,
      exposure: EXPOSURE_RANGE,
    },
    presets: SKY_PRESET_LIST.map((p) => ({
      id: p.id,
      label: p.label,
      shortLabel: p.shortLabel,
      sunAzimuth: p.sunAzimuth,
      sunElevation: p.sunElevation,
      exposure: p.exposure,
      swatchTop: p.swatchTop,
      swatchBottom: p.swatchBottom,
      isStudio: p.isStudio,
    })),
  };
}
