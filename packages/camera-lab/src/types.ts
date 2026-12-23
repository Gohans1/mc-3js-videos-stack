import type {
  ActiveDomainId,
  AssetAnglePreset,
  AssetCategoryId,
  AssetScale,
  AssetTelemetry,
  DanceAnglePreset,
  DanceCredit,
  DanceMeta,
  DanceTelemetry,
  DomainId,
} from "./domains/types";
import type {
  SkyPresetId,
  SkyPresetMeta,
  SkyState,
} from "./engine/skyRig";
import {
  DEFAULT_SKY_PRESET,
  EXPOSURE_RANGE,
  SKY_PRESET_IDS,
  SKY_PRESET_LIST,
  SKY_PRESETS,
  SUN_AZIMUTH_RANGE,
  SUN_ELEVATION_RANGE,
} from "./engine/skyRig";
import type { MoveMode } from "./engine/stageFlight";

export {
  DEFAULT_SKY_PRESET,
  EXPOSURE_RANGE,
  SKY_PRESET_IDS,
  SKY_PRESET_LIST,
  SKY_PRESETS,
  SUN_AZIMUTH_RANGE,
  SUN_ELEVATION_RANGE,
};
export type { SkyPresetId, SkyPresetMeta, SkyState };

export type {
  ActiveDomainId,
  AssetAnglePreset,
  AssetCategoryId,
  AssetScale,
  AssetTelemetry,
  DanceAnglePreset,
  DanceCredit,
  DanceMeta,
  DanceTelemetry,
  DomainId,
};

export type CategoryId = "angle" | "size" | "framing" | "motion" | "speed" | "lens";

export interface CategoryMeta {
  id: CategoryId;
  label: string;
  shortLabel: string;
  order: number;
  domain?: DomainId;
}

export type ParamKey =
  | "fov"
  | "distance"
  | "height"
  | "roll"
  | "speed"
  | "focusDist"
  | "aperture"
  | "shake"
  | "intensity";

export interface ParamDef {
  key: ParamKey;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  precision: number;
}

export type ResolvedParams = Record<ParamKey, number>;

export type GuideId = "thirds" | "center" | "horizon" | "safe";

export type ViewMode = "cam" | "split" | "director";

export const DEFAULT_PRESET_ID: PresetId = "dolly-zoom";

export const DEFAULT_VIEW_MODE: ViewMode = "split";

export const DEFAULT_DANCE_ANGLE: DanceAnglePreset = "three-quarter";

export const DEFAULT_ASSET_ID = "set-executive-office";

export const DEFAULT_ASSET_ANGLE: AssetAnglePreset = "three-quarter";

export interface ViewportRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ViewportLayout {
  width: number;
  height: number;
  sideBySide: boolean;
  cameraA: ViewportRect;
  cameraB: ViewportRect | null;
  director: ViewportRect | null;
  divider: ViewportRect | null;
}

export type ThemeMode = "dark" | "light";

export type SceneMode = "stage" | "match-ring";

export type PresetId =
  | "top-down"
  | "high-angle"
  | "eye-level"
  | "low-angle"
  | "ground-level"
  | "ots"
  | "pov"
  | "dutch"
  | "ews"
  | "ws"
  | "fs"
  | "ms"
  | "mcu"
  | "cu"
  | "ecu"
  | "two-shot"
  | "locked-off"
  | "centered"
  | "rule-of-thirds"
  | "tilt"
  | "pan"
  | "lock-on"
  | "horizon-lock"
  | "roll-bank"
  | "dolly-in"
  | "truck"
  | "pedestal"
  | "crane"
  | "follow"
  | "orbit"
  | "fly-through"
  | "one-take"
  | "gimbal"
  | "handheld"
  | "linear"
  | "slow-drift"
  | "ease-in-out"
  | "speed-ramp"
  | "match-speed"
  | "hard-cut"
  | "whip-pan"
  | "match-cut"
  | "wide-fov"
  | "normal-fov"
  | "telephoto-fov"
  | "optical-zoom"
  | "dolly-zoom"
  | "shallow-dof"
  | "deep-focus"
  | "rack-focus";

export type GlyphId = PresetId;

export interface LightingSample {
  keyAzimuthDeg?: number;
  keyElevationDeg?: number;
  keyIntensity?: number;
  fillRatio?: number;
  rimIntensity?: number;
  kelvin?: number;
}

export interface CameraSample {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
  rollDeg: number;
  focusDist: number;
  fstop: number;
  motionBlur: [number, number];
  cutFlash: number;
  speedNorm: number;
  actorProgress: number;
  sceneMode: SceneMode;
  hideHeroHead: boolean;
  showPovHands: boolean;
  lighting?: LightingSample;
}

export interface ShotPreset {
  id: PresetId;
  category: CategoryId;
  domain?: DomainId;
  label: string;
  badge?: string;
  glyph: GlyphId;
  compareWith?: PresetId;
  guides: readonly GuideId[];
  durationSec: number;
  showSpeedCurve: boolean;
  controls: readonly ParamKey[];
  defaults: Partial<Record<ParamKey, number>>;
  directorPrompt: (p: ResolvedParams) => string;
  evaluate: (t01: number, p: ResolvedParams, out: CameraSample) => void;
}

export interface VelocitySample {
  t: number;
  speedNorm: number;
  fov: number;
  focusDist: number;
}

export interface StructuredShotSpec {
  presetId: PresetId;
  category: CategoryId;
  label: string;
  t: number;
  durationSec: number;
  pos: [number, number, number];
  target: [number, number, number];
  fovDeg: number;
  mm: number;
  fstop: number;
  focusDist: number;
  rollDeg: number;
  speedNorm: number;
  params: ResolvedParams;
  directorPrompt: string;
}

export interface EngineTelemetry {
  domain: ActiveDomainId;
  presetId: PresetId;
  compareId: PresetId | null;
  t: number;
  durationSec: number;
  playing: boolean;
  playbackRate: number;
  viewMode: ViewMode;
  mm: number;
  fov: number;
  fstop: number;
  focusDist: number;
  distanceToSubject: number;
  rollDeg: number;
  speedMs: number;
  speedNorm: number;
  drawCalls: number;
  dpr: number;
  fps: number;
  directorPrompt: string;
  structuredSpec: StructuredShotSpec;
  compareTelemetry: {
    mm: number;
    fov: number;
    fstop: number;
    focusDist: number;
    distanceToSubject: number;
    rollDeg: number;
  } | null;
  danceTelemetry: DanceTelemetry | null;
  assetTelemetry: AssetTelemetry | null;
  layout: ViewportLayout;
}

export interface CameraLabState {
  domain: ActiveDomainId;
  presetId: PresetId;
  compareEnabled: boolean;
  compareId: PresetId | null;
  playing: boolean;
  loop: boolean;
  playbackRate: number;
  t: number;
  viewMode: ViewMode;
  guides: readonly GuideId[];
  theme: ThemeMode;
  params: ResolvedParams;
  danceId: string;
  danceAngle: DanceAnglePreset;
  danceLoading: boolean;
  assetId: string;
  assetAngle: AssetAnglePreset;
  assetCutaway: boolean;
  assetLoading: boolean;
  flySpeed: number;
  moveMode: MoveMode;
  skyPreset: SkyPresetId;
  sunAzimuth: number;
  sunElevation: number;
  exposure: number;
}

export interface CameraLabEngineApi {
  setDomain: (domain: ActiveDomainId) => Promise<void>;
  selectPreset: (id: PresetId | (string & {})) => void;
  selectDance: (id: string) => Promise<void>;
  setDanceAngle: (angle: DanceAnglePreset) => void;
  prefetchDance: (id: string) => void;
  selectAsset: (id: string) => Promise<void>;
  prefetchAsset: (id: string) => void;
  setAssetAngle: (angle: AssetAnglePreset) => void;
  setAssetCutaway: (cutaway: boolean) => void;
  resetStageView: () => void;
  warmUp: () => Promise<void>;
  flightPress: (code: string, atSec: number) => boolean;
  flightRelease: (code: string) => void;
  setFlySpeed: (mps: number) => void;
  setMoveMode: (mode: MoveMode) => void;
  flightClear: () => void;
  seek: (t01: number) => void;
  setPlaying: (playing: boolean) => void;
  setLoop: (loop: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setParam: (key: ParamKey, value: number) => void;
  resetParams: () => void;
  setViewMode: (mode: ViewMode) => void;
  setCompare: (enabled: boolean, presetBId?: PresetId | (string & {}) | null) => void;
  setGuides: (guides: readonly GuideId[]) => void;
  setTheme: (theme: ThemeMode) => void;
  setSkyState: (partial: Partial<SkyState>) => void;
  setSkyPreset: (preset: SkyPresetId) => void;
  setSunAzimuth: (deg: number) => void;
  setSunElevation: (deg: number) => void;
  setExposure: (ev: number) => void;
  resetSky: () => void;
  tapFocus: (ndcX: number, ndcY: number) => number | null;
  getState: () => CameraLabState;
  getTelemetry: () => EngineTelemetry;
  getDirectorPrompt: () => string;
  getStructuredSpec: () => StructuredShotSpec;
  captureDataUrl: (mime?: string, quality?: number) => string;
  captureFrame: (opts?: {
    mime?: string;
    quality?: number;
    width?: number;
    height?: number;
  }) => { dataUrl: string; width: number; height: number };
  subscribeFrame: (cb: (telemetry: EngineTelemetry) => void) => () => void;
  subscribeState: (cb: (state: CameraLabState) => void) => () => void;
  dispose: () => void;
}
