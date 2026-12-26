import type * as THREE from "three";

import type { MoveMode } from "../engine/stageFlight";

export type DomainId = "camera" | "dances" | "assets" | "worlds" | "lighting" | "characters";

export type ActiveDomainId = "camera" | "dances" | "assets" | "worlds";

export type DanceAnglePreset = "front" | "three-quarter" | "side" | "full";

export type DanceTier = "S" | "A" | "B";

export interface DanceCredit {
  readonly title: string;
  readonly source: string;
  readonly author: string;
  readonly url: string;
  readonly license: string;
}

export type DanceKind = "fortnite" | "dance-outro";

export interface DanceMeta {
  readonly id: string;
  readonly kind: DanceKind;
  readonly title: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly tier: DanceTier;
  readonly mood: string;
  readonly tags: readonly string[];
  readonly signatureMoves: string;
  readonly durationSec: number;
  readonly fps: number;
  readonly frames: number;
  readonly loop: boolean;
  readonly bpm?: number;
  readonly hash: string;
  readonly binBytes: number;
  readonly credit: DanceCredit;
}

export interface DanceTelemetry {
  danceId: string;
  title: string;
  tier: DanceTier;
  bpm: number | null;
  angle: DanceAnglePreset;
  t: number;
  durationSec: number;
  loading: boolean;
  error: string | null;
  frames: number;
  fps: number;
  boneCount: number;
  cacheSize: number;
  drawCalls: number;
  cameraYawDeg: number;
  cameraPitchDeg: number;
  cameraDistance: number;
  cameraPosition: readonly [number, number, number];
  cameraTarget: readonly [number, number, number];
  flying: boolean;
}

export interface StageDomainContext {
  scene: THREE.Scene;
  canvas: HTMLCanvasElement;
  theme: "dark" | "light";
  markDirty: () => void;
  setStudioFloorVisible: (visible: boolean) => void;
  invalidateShadow?: () => void;
}

export interface StageFlightControls {
  flyPress: (code: string, atSec: number) => boolean;
  flyRelease: (code: string) => void;
  setFlySpeed: (mps: number) => void;
  setMoveMode: (mode: MoveMode) => void;
  flyClear: () => void;
}

export interface StageDomainController extends StageFlightControls {
  mount: (ctx: StageDomainContext) => void;
  unmount: () => void;
  update: (elapsedMs: number, t01: number, playing: boolean) => boolean;
  render: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    widthPx: number,
    heightPx: number,
    dpr: number,
  ) => void;
  setTheme: (theme: "dark" | "light") => void;
  resetView: () => void;
  dispose: () => void;
}

export type AssetScale = "set" | "prop";

export type AssetCategoryId =
  | "sets"
  | "office"
  | "home"
  | "food"
  | "tech"
  | "street"
  | "docs"
  | "hardware"
  | "cloth"
  | "outdoor"
  | "urban";

export type AssetAnglePreset = "three-quarter" | "front" | "side" | "top";

export interface AssetTelemetry {
  assetId: string;
  label: string;
  scale: AssetScale;
  category: AssetCategoryId;
  subpath: string;
  angle: AssetAnglePreset;
  cutaway: boolean;
  supportsCutaway: boolean;
  loading: boolean;
  streaming?: boolean;
  streamStage?: string | null;
  error: string | null;
  boundsMeters: [number, number, number];
  meshCount: number;
  hasAnimation: boolean;
  importSnippet: string;
  cameraPosition: readonly [number, number, number];
  cameraTarget: readonly [number, number, number];
  flying: boolean;
}

export interface AssetsStageControllerApi extends StageFlightControls {
  mount: (ctx: StageDomainContext) => void;
  unmount: () => void;
  loadAsset: (id: string) => Promise<void>;
  setAngle: (angle: AssetAnglePreset) => void;
  setCutaway: (on: boolean) => void;
  resetView: () => void;
  update: (dtSec: number, tSec: number, playing: boolean) => boolean;
  render: (renderer: THREE.WebGLRenderer, scene: THREE.Scene, w: number, h: number) => void;
  setTheme: (theme: "dark" | "light") => void;
  syncSkyLighting: (
    keyDirection: THREE.Vector3,
    defaultKeyPosition: THREE.Vector3,
    baseFogNear: number,
    baseFogFar: number,
  ) => void;
  getTelemetry: () => AssetTelemetry;
  dispose: () => void;
}

export interface DomainMeta {
  readonly id: DomainId;
  readonly label: string;
  readonly shortLabel: string;
  readonly status: "active" | "planned";
  readonly description: string;
}
