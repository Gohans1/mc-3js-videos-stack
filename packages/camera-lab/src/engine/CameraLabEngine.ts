import { mmOf } from "film-kit/lens";
import * as THREE from "three";

import type { DancesStageController } from "../dances/DancesStageController";
import type { AssetsStageControllerApi, StageDomainContext } from "../domains/types";
import { createEmptyCameraSample, PARAM_DEFS, resolveParams } from "../presets";
import {
  type ActiveDomainId,
  type AssetAnglePreset,
  type CameraLabEngineApi,
  type CameraLabState,
  type CameraSample,
  type DanceAnglePreset,
  DEFAULT_ASSET_ANGLE,
  DEFAULT_ASSET_ID,
  DEFAULT_DANCE_ANGLE,
  DEFAULT_PRESET_ID,
  DEFAULT_VIEW_MODE,
  type EngineTelemetry,
  type GuideId,
  type ParamKey,
  type PresetId,
  type ResolvedParams,
  type ShotPreset,
  type SkyPresetId,
  type StructuredShotSpec,
  type ThemeMode,
  type ViewMode,
  type ViewportLayout,
  type ViewportRect,
} from "../types";
import { DirectorRig } from "./director";
import {
  ASPECT_16_9,
  type DprLadderState,
  advancePlaybackTime,
  computeCameraOrientation,
  computeViewportLayout,
  createDprLadder,
  resolveComparePresetId,
  resolvePreset,
  stepDprLadder,
} from "./engineMath";
import { LightingRig } from "./lighting";
import { PostFxPipeline } from "./postfx";
import {
  clampExposure,
  clampSunElevation,
  defaultSkyStateForPreset,
  isSkyPresetId,
  normalizeSunAzimuth,
  resolveInitialSkyState,
  saveSkyState,
  type SkyState,
} from "./skyRig";
import { SoundstageScene } from "./soundstage";
import {
  clampFlySpeed,
  loadFlySpeed,
  loadMoveMode,
  type MoveMode,
  saveFlySpeed,
  saveMoveMode,
} from "./stageFlight";

export {
  type DprLadderState,
  type ViewportLayout,
  type ViewportRect,
  advancePlaybackTime,
  computeCameraOrientation,
  computeViewportLayout,
  createDprLadder,
  resolveComparePresetId,
  stepDprLadder,
};

const isMobileDevice = (): boolean => {
  if (typeof window === "undefined") return false;
  const coarse =
    typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  return coarse || window.innerWidth < 768;
};

export class CameraLabEngine implements CameraLabEngineApi {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly lightingRig: LightingRig;
  private readonly soundstage: SoundstageScene;
  private readonly director: DirectorRig;
  private readonly postfx: PostFxPipeline;

  private readonly shotCameraA = new THREE.PerspectiveCamera(32, ASPECT_16_9, 0.1, 120);
  private readonly shotCameraB = new THREE.PerspectiveCamera(32, ASPECT_16_9, 0.1, 120);

  private readonly sampleA: CameraSample = createEmptyCameraSample();
  private readonly sampleB: CameraSample = createEmptyCameraSample();
  private readonly speedScratchSample: CameraSample = createEmptyCameraSample();

  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchTarget = new THREE.Vector3();
  private readonly scratchFwd = new THREE.Vector3();
  private readonly scratchUp = new THREE.Vector3();
  private readonly scratchMat = new THREE.Matrix4();
  private readonly scratchRollQuat = new THREE.Quaternion();
  private readonly scratchKeyDir = new THREE.Vector3();
  private readonly scratchKeyPos = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly rayNdc = new THREE.Vector2();
  private readonly dividerColor = new THREE.Color(0x403e3c);

  private readonly frameListeners = new Set<(telemetry: EngineTelemetry) => void>();
  private readonly stateListeners = new Set<(state: CameraLabState) => void>();

  private readonly dprLadder: DprLadderState;
  private currentDpr: number;
  private cssWidth = 0;
  private cssHeight = 0;
  private currentLayout: ViewportLayout = {
    width: 1,
    height: 1,
    sideBySide: false,
    cameraA: { x: 0, y: 0, w: 1, h: 1 },
    cameraB: null,
    director: null,
    divider: null,
  };
  private cssLayout: ViewportLayout = {
    width: 1,
    height: 1,
    sideBySide: false,
    cameraA: { x: 0, y: 0, w: 1, h: 1 },
    cameraB: null,
    director: null,
    divider: null,
  };

  private state: CameraLabState;
  private activePreset: ShotPreset;
  private comparePreset: ShotPreset | null = null;
  private compareParams: ResolvedParams | null = null;

  private rafId = 0;
  private dirty = true;
  private layoutDirty = true;
  private splineDirty = true;
  private shadowDirty = true;
  private disposed = false;
  private contextLost = false;
  private warming = false;
  private lastTickMs = 0;
  private fpsEstimate = 60;
  private lastDrawCalls = 0;
  private assetsClockSec = 0;
  private domainLoadSeq = 0;
  private assetSelectSeq = 0;
  private mountedDomain: ActiveDomainId = "camera";

  private lastEvaluatedT = -1;
  private lastEvaluatedPresetId: PresetId | null = null;
  private lastCompareEvaluatedT = -1;
  private lastCompareEvaluatedId: PresetId | null = null;
  private cachedDirectorPrompt: string | null = null;

  private directorDragging = false;
  private directorPointerId = -1;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private dancesController: DancesStageController | null = null;
  private dancesControllerPromise: Promise<DancesStageController | null> | null = null;
  private assetsController: AssetsStageControllerApi | null = null;
  private assetsControllerPromise: Promise<AssetsStageControllerApi | null> | null = null;
  private loadDancesModule: () => Promise<typeof import("../dances/DancesStageController")> = () =>
    import("../dances/DancesStageController");
  private loadAssetsModule: () => Promise<typeof import("../assets/AssetsStageController")> = () =>
    import("../assets/AssetsStageController");
  private loadDanceClipModule: () => Promise<typeof import("../dances/clipLoader")> = () =>
    import("../dances/clipLoader");
  private loadAssetLoaderModule: () => Promise<typeof import("../assets/assetsLoader")> = () =>
    import("../assets/assetsLoader");

  private readonly resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, initialState?: Partial<CameraLabState>) {
    this.canvas = canvas;
    const mobile = isMobileDevice();
    this.dprLadder = createDprLadder(
      mobile,
      typeof window !== "undefined" ? window.devicePixelRatio : 1,
    );
    this.currentDpr = this.dprLadder.rungs[0] ?? 1.0;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
      alpha: false,
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false,
    });
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;

    const initialPreset = resolvePreset(initialState?.presetId ?? DEFAULT_PRESET_ID);
    const initialParams = resolveParams(initialPreset, initialState?.params);
    const initialTheme: ThemeMode = "dark";
    const initialCompareEnabled = Boolean(initialState?.compareEnabled);
    const initialCompareId = initialCompareEnabled
      ? resolveComparePresetId(initialPreset, initialState?.compareId)
      : initialState?.compareId && initialState.compareId !== initialPreset.id
        ? initialState.compareId
        : resolveComparePresetId(initialPreset, null);
    const initialDomain: ActiveDomainId =
      initialState?.domain === "dances" ||
      initialState?.domain === "assets" ||
      initialState?.domain === "worlds"
        ? initialState.domain
        : "camera";
    const initialSky = resolveInitialSkyState(initialState);

    this.activePreset = initialPreset;
    this.state = {
      domain: initialDomain,
      presetId: initialPreset.id,
      compareEnabled: initialCompareEnabled,
      compareId: initialCompareId,
      playing: initialState?.playing ?? true,
      loop: initialState?.loop ?? true,
      playbackRate: THREE.MathUtils.clamp(initialState?.playbackRate ?? 1, 0.1, 4),
      t: THREE.MathUtils.clamp(initialState?.t ?? 0, 0, 1),
      viewMode: initialState?.viewMode ?? DEFAULT_VIEW_MODE,
      guides: initialState?.guides ? [...initialState.guides] : [...initialPreset.guides],
      theme: initialTheme,
      params: initialParams,
      danceId: initialState?.danceId ?? "default",
      danceAngle: initialState?.danceAngle ?? DEFAULT_DANCE_ANGLE,
      danceLoading: false,
      assetId: initialState?.assetId ?? DEFAULT_ASSET_ID,
      assetAngle: initialState?.assetAngle ?? DEFAULT_ASSET_ANGLE,
      assetCutaway: initialState?.assetCutaway ?? true,
      assetLoading: false,
      flySpeed: loadFlySpeed(),
      moveMode: loadMoveMode(),
      skyPreset: initialSky.skyPreset,
      sunAzimuth: initialSky.sunAzimuth,
      sunElevation: initialSky.sunElevation,
      exposure: initialSky.exposure,
    };

    this.syncComparePreset();

    this.shotCameraA.layers.enable(0);
    this.shotCameraA.layers.enable(3);
    this.shotCameraB.layers.enable(0);
    this.shotCameraB.layers.enable(3);

    this.lightingRig = new LightingRig(this.renderer, this.scene, initialTheme, initialSky, mobile);
    this.soundstage = new SoundstageScene(this.scene);
    this.soundstage.setTheme(initialTheme);
    this.director = new DirectorRig(this.scene);
    this.postfx = new PostFxPipeline(mobile);

    this.syncCanvasSize();
    this.bindEvents();

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (this.syncCanvasSize(rect?.width, rect?.height)) {
          this.markDirty();
        }
      });
      this.resizeObserver.observe(canvas);
    }

    if (initialDomain !== "camera") {
      void this.activateDomain(initialDomain);
    }
    if (!this.isHidden()) {
      this.scheduleTick();
    }
  }

  private isHidden(): boolean {
    return typeof document !== "undefined" && document.hidden;
  }

  private invalidateSampleCache(): void {
    this.lastEvaluatedT = -1;
    this.lastEvaluatedPresetId = null;
    this.lastCompareEvaluatedT = -1;
    this.lastCompareEvaluatedId = null;
    this.cachedDirectorPrompt = null;
  }

  private readonly invalidateShadow = (): void => {
    this.shadowDirty = true;
  };

  private flushShadowIfDirty(): void {
    if (this.shadowDirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }
  }

  private ensureSampleA(): void {
    if (
      this.lastEvaluatedPresetId === this.activePreset.id &&
      this.lastEvaluatedT === this.state.t
    ) {
      return;
    }
    this.activePreset.evaluate(this.state.t, this.state.params, this.sampleA);
    this.lastEvaluatedPresetId = this.activePreset.id;
    this.lastEvaluatedT = this.state.t;
  }

  private ensureSampleB(): void {
    if (!this.comparePreset || !this.compareParams) return;
    if (
      this.lastCompareEvaluatedId === this.comparePreset.id &&
      this.lastCompareEvaluatedT === this.state.t
    ) {
      return;
    }
    this.comparePreset.evaluate(this.state.t, this.compareParams, this.sampleB);
    this.lastCompareEvaluatedId = this.comparePreset.id;
    this.lastCompareEvaluatedT = this.state.t;
  }

  private syncComparePreset(): void {
    if (this.state.compareEnabled) {
      const targetId = resolveComparePresetId(this.activePreset, this.state.compareId);
      const presetB = resolvePreset(targetId);
      this.state.compareId = presetB.id;
      this.comparePreset = presetB;
      this.compareParams = resolveParams(presetB);
    } else {
      this.comparePreset = null;
      this.compareParams = null;
    }
    this.lastCompareEvaluatedT = -1;
    this.lastCompareEvaluatedId = null;
    this.splineDirty = true;
  }

  private syncCanvasSize(nextWidth?: number, nextHeight?: number): boolean {
    const rawW =
      nextWidth && nextWidth > 0 ? nextWidth : this.canvas.clientWidth || this.canvas.width || 640;
    const rawH =
      nextHeight && nextHeight > 0
        ? nextHeight
        : this.canvas.clientHeight || this.canvas.height || 360;
    const w = Math.max(2, Math.round(rawW));
    const h = Math.max(2, Math.round(rawH));
    const dprChanged = this.renderer.getPixelRatio() !== this.currentDpr;
    if (w === this.cssWidth && h === this.cssHeight && !dprChanged) {
      return false;
    }
    this.cssWidth = w;
    this.cssHeight = h;
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(w, h, false);
    this.layoutDirty = true;
    this.updateLayout();
    return true;
  }

  private updateLayout(): void {
    this.layoutDirty = false;
    const bufW = Math.max(2, Math.round(this.cssWidth * this.currentDpr));
    const bufH = Math.max(2, Math.round(this.cssHeight * this.currentDpr));
    const effectiveViewMode: ViewMode = this.state.domain === "camera" ? this.state.viewMode : "cam";
    const effectiveCompare = this.state.domain === "camera" ? this.state.compareEnabled : false;
    this.currentLayout = computeViewportLayout(
      bufW,
      bufH,
      effectiveViewMode,
      effectiveCompare,
      this.cssWidth,
    );
    this.cssLayout = computeViewportLayout(
      this.cssWidth,
      this.cssHeight,
      effectiveViewMode,
      effectiveCompare,
      this.cssWidth,
    );
  }

  private hitTestDirector(clientX: number, clientY: number): boolean {
    const dir = this.currentLayout.director;
    if (!dir) return false;
    const rect = this.canvas.getBoundingClientRect();
    const px = (clientX - rect.left) * this.currentDpr;
    const py = (rect.height - (clientY - rect.top)) * this.currentDpr;
    return px >= dir.x && px <= dir.x + dir.w && py >= dir.y && py <= dir.y + dir.h;
  }

  private readonly onVisibilityChange = (): void => {
    if (this.disposed) return;
    if (this.isHidden()) {
      this.stopTick();
    } else if (this.state.playing || this.dirty) {
      this.lastTickMs = 0;
      this.scheduleTick();
    }
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.disposed || this.state.domain !== "camera") return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (!this.hitTestDirector(e.clientX, e.clientY)) return;
    this.directorDragging = true;
    this.directorPointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.directorDragging || e.pointerId !== this.directorPointerId) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.director.orbitBy(dx * 0.0085, dy * 0.0075);
    this.markDirty();
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.directorPointerId) return;
    this.directorDragging = false;
    this.directorPointerId = -1;
    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.disposed || this.state.domain !== "camera") return;
    if (!this.hitTestDirector(e.clientX, e.clientY)) return;
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.08 : 0.925;
    this.director.zoomBy(factor);
    this.markDirty();
  };

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.stopTick();
    console.error("[camera-lab] WebGL context lost");
    this.emitState();
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.postfx.releaseTargets();
    this.lightingRig.handleContextRestored();
    if (this.state.domain === "assets" && this.assetsController) {
      const [fogNear, fogFar] = this.lightingRig.getBaseFogRange();
      this.assetsController.syncSkyLighting(
        this.lightingRig.getKeyDirection(this.scratchKeyDir),
        this.lightingRig.getDefaultKeyPosition(this.scratchKeyPos),
        fogNear,
        fogFar,
      );
    }
    this.shadowDirty = true;
    this.layoutDirty = true;
    this.dirty = true;
    if (!this.disposed && !this.isHidden()) {
      this.lastTickMs = 0;
      this.scheduleTick();
    }
    this.emitState();
  };

  private bindEvents(): void {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
  }

  private unbindEvents(): void {
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.resizeObserver?.disconnect();
  }

  private markDirty(): void {
    this.dirty = true;
    if (!this.disposed && !this.contextLost && !this.isHidden()) {
      this.scheduleTick();
    }
  }

  private scheduleTick(): void {
    if (this.rafId !== 0 || this.disposed || this.contextLost || this.warming) return;
    this.rafId = requestAnimationFrame(this.onTick);
  }

  private stopTick(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.lastTickMs = 0;
  }

  private readonly onTick = (nowMs: number): void => {
    this.rafId = 0;
    if (this.disposed || this.contextLost || this.isHidden()) return;

    const elapsedMs =
      this.lastTickMs > 0 ? Math.min(100, Math.max(0, nowMs - this.lastTickMs)) : 16.67;
    this.lastTickMs = nowMs;

    let pausedAtEnd = false;
    let keepAnimating = false;
    if (this.state.domain === "camera") {
      if (this.state.playing) {
        const stepT = advancePlaybackTime(
          this.state.t,
          elapsedMs,
          this.activePreset.durationSec,
          this.state.playbackRate,
          this.state.loop,
        );
        this.state.t = stepT.nextT;
        if (stepT.reachedEnd) {
          this.state.playing = false;
          pausedAtEnd = true;
        }
        this.dirty = true;
      }
    } else if (this.state.domain === "dances") {
      if (this.state.playing && !this.state.danceLoading) {
        const durSec = this.dancesController?.getDurationSec() ?? 4;
        const stepT = advancePlaybackTime(
          this.state.t,
          elapsedMs,
          durSec,
          this.state.playbackRate,
          this.state.loop,
        );
        this.state.t = stepT.nextT;
        if (stepT.reachedEnd) {
          this.state.playing = false;
          pausedAtEnd = true;
        }
        this.dirty = true;
      }
      if (this.dancesController?.update(elapsedMs, this.state.t, this.state.playing)) {
        this.dirty = true;
        keepAnimating = true;
      }
    } else if (this.state.domain === "assets") {
      if (this.state.playing) {
        this.assetsClockSec += (elapsedMs / 1000) * this.state.playbackRate;
      }
      if (
        this.assetsController?.update(
          elapsedMs / 1000,
          this.assetsClockSec,
          this.state.playing,
        )
      ) {
        this.dirty = true;
        keepAnimating = true;
      }
    }

    if (this.dirty) {
      const renderStart = performance.now();
      this.renderFrameNow();
      const renderMs = performance.now() - renderStart;
      this.dirty = false;

      if (this.state.playing) {
        const frameSpan = Math.max(renderMs, elapsedMs);
        this.fpsEstimate = this.fpsEstimate * 0.88 + (1000 / Math.max(4, frameSpan)) * 0.12;
        const step = stepDprLadder(this.dprLadder, frameSpan, elapsedMs);
        if (step.changed) {
          this.currentDpr = step.dpr;
          this.syncCanvasSize();
          this.dirty = true;
        }
      }

      if (pausedAtEnd) {
        this.emitState();
      }

      if (this.frameListeners.size > 0) {
        const telemetry = this.buildTelemetry(false);
        for (const cb of this.frameListeners) {
          cb(telemetry);
        }
      }
    }

    const activeMotion =
      this.state.domain === "camera" || this.state.domain === "dances"
        ? this.state.playing
        : false;
    if (activeMotion || keepAnimating || this.dirty) {
      this.scheduleTick();
    } else {
      this.lastTickMs = 0;
    }
  };

  private applySampleToCamera(
    camera: THREE.PerspectiveCamera,
    sample: CameraSample,
    aspect: number,
  ): void {
    camera.position.set(sample.pos[0], sample.pos[1], sample.pos[2]);
    camera.fov = sample.fov;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();

    computeCameraOrientation(
      sample.pos,
      sample.target,
      sample.rollDeg,
      camera.quaternion,
      this.scratchPos,
      this.scratchTarget,
      this.scratchFwd,
      this.scratchUp,
      this.scratchMat,
      this.scratchRollQuat,
    );
    camera.updateMatrixWorld();
  }

  private isWebGLContextLost(): boolean {
    return this.contextLost || Boolean(this.renderer.getContext()?.isContextLost?.());
  }

  async warmUp(): Promise<void> {
    if (this.warming) return;
    this.warming = true;
    this.stopTick();
    const offscreen = new THREE.WebGLRenderTarget(1, 1);
    const passes = [
      [this.scene, this.shotCameraA, null],
      [this.scene, this.shotCameraA, offscreen],
      [this.scene, this.director.camera, null],
      ...this.postfx
        .passes()
        .map(({ mesh, onscreen }) => [mesh, this.shotCameraA, onscreen ? null : offscreen] as const),
    ] as const;
    try {
      for (const [scene, camera, target] of passes) {
        if (this.disposed || this.isWebGLContextLost()) return;
        this.renderer.setRenderTarget(target);
        const compiled = this.renderer.compileAsync(scene, camera);
        this.renderer.setRenderTarget(null);
        await compiled;
      }
    } finally {
      offscreen.dispose();
      this.warming = false;
      this.markDirty();
    }
  }

  renderFrameNow(): void {
    if (this.disposed || this.isWebGLContextLost()) return;
    if (this.state.domain === "worlds") return;

    if (this.layoutDirty) {
      this.updateLayout();
    }
    const layout = this.cssLayout;

    if (this.state.domain === "dances") {
      if (this.dancesController) {
        this.dancesController.syncTime(this.state.t);
        this.flushShadowIfDirty();
        this.renderer.info.reset();
        this.dancesController.render(
          this.renderer,
          this.scene,
          this.cssWidth,
          this.cssHeight,
          this.currentDpr,
        );
        this.lastDrawCalls = this.renderer.info.render.calls;
      }
      return;
    }

    if (this.state.domain === "assets") {
      if (this.assetsController) {
        this.flushShadowIfDirty();
        this.renderer.info.reset();
        this.assetsController.render(this.renderer, this.scene, this.cssWidth, this.cssHeight);
        this.lastDrawCalls = this.renderer.info.render.calls;
      }
      return;
    }

    if (this.splineDirty && layout.director) {
      this.director.rebuildSpline(
        this.activePreset,
        this.state.params,
        this.comparePreset,
        this.compareParams,
      );
      this.splineDirty = false;
    }

    this.ensureSampleA();
    if (this.lightingRig.applyLightingOverride(this.sampleA.lighting)) {
      this.shadowDirty = true;
    }

    const hasCameraA = layout.cameraA.w > 0 && layout.cameraA.h > 0;
    const aspectA = hasCameraA ? layout.cameraA.w / Math.max(1, layout.cameraA.h) : ASPECT_16_9;
    this.applySampleToCamera(this.shotCameraA, this.sampleA, aspectA);

    let activeCamB: THREE.PerspectiveCamera | null = null;
    let activeSampleB: CameraSample | null = null;
    if (this.state.compareEnabled && this.comparePreset && this.compareParams && layout.cameraB) {
      this.ensureSampleB();
      const aspectB = layout.cameraB.w / Math.max(1, layout.cameraB.h);
      this.applySampleToCamera(this.shotCameraB, this.sampleB, aspectB);
      activeCamB = this.shotCameraB;
      activeSampleB = this.sampleB;
    }

    if (layout.director) {
      this.director.updateFromCameras(this.shotCameraA, this.sampleA, activeCamB, activeSampleB);
    }

    if (hasCameraA || layout.director) {
      if (this.soundstage.applySample(this.sampleA, this.shotCameraA)) {
        this.shadowDirty = true;
      }
    }

    this.flushShadowIfDirty();
    this.renderer.info.reset();

    const skyDomeActive = this.state.skyPreset !== "studio";

    if (hasCameraA) {
      this.postfx.renderViewport(
        this.renderer,
        this.scene,
        this.shotCameraA,
        layout.cameraA.x,
        layout.cameraA.y,
        layout.cameraA.w,
        layout.cameraA.h,
        this.sampleA.focusDist,
        this.sampleA.fstop,
        this.sampleA.motionBlur[0],
        this.sampleA.motionBlur[1],
        this.sampleA.cutFlash,
        this.currentDpr,
        skyDomeActive,
      );
    }

    if (layout.cameraB && activeCamB && activeSampleB) {
      if (this.soundstage.applySample(activeSampleB, activeCamB)) {
        this.renderer.shadowMap.needsUpdate = true;
      }
      this.postfx.renderViewport(
        this.renderer,
        this.scene,
        activeCamB,
        layout.cameraB.x,
        layout.cameraB.y,
        layout.cameraB.w,
        layout.cameraB.h,
        activeSampleB.focusDist,
        activeSampleB.fstop,
        activeSampleB.motionBlur[0],
        activeSampleB.motionBlur[1],
        activeSampleB.cutFlash,
        this.currentDpr,
        skyDomeActive,
      );
    }

    if (layout.director) {
      if (layout.cameraB) {
        this.soundstage.applySample(this.sampleA, this.shotCameraA);
      }
      this.director.camera.aspect = layout.director.w / Math.max(1, layout.director.h);
      this.director.camera.updateProjectionMatrix();

      this.renderer.setRenderTarget(null);
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(
        layout.director.x,
        layout.director.y,
        layout.director.w,
        layout.director.h,
      );
      this.renderer.setScissor(
        layout.director.x,
        layout.director.y,
        layout.director.w,
        layout.director.h,
      );
      this.renderer.clearDepth();
      this.renderer.render(this.scene, this.director.camera);
    }

    if (layout.divider) {
      this.renderer.setRenderTarget(null);
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(
        layout.divider.x,
        layout.divider.y,
        layout.divider.w,
        layout.divider.h,
      );
      this.renderer.setScissor(
        layout.divider.x,
        layout.divider.y,
        layout.divider.w,
        layout.divider.h,
      );
      this.renderer.setClearColor(this.dividerColor, 1);
      this.renderer.clear(true, false, false);
    }

    this.renderer.setScissorTest(false);
    this.lastDrawCalls = this.renderer.info.render.calls;
  }

  private emitState(): void {
    if (this.stateListeners.size === 0) return;
    const snap = this.getState();
    for (const cb of this.stateListeners) {
      cb(snap);
    }
  }

  private emitFrame(): void {
    if (this.frameListeners.size === 0) return;
    const telemetry = this.buildTelemetry(false);
    for (const cb of this.frameListeners) {
      cb(telemetry);
    }
  }

  private createDomainContext(): StageDomainContext {
    return {
      scene: this.scene,
      canvas: this.canvas,
      theme: this.state.theme,
      markDirty: () => this.markDirty(),
      setStudioFloorVisible: (visible: boolean) => this.soundstage.setStudioFloorVisible(visible),
      invalidateShadow: this.invalidateShadow,
    };
  }

  private async ensureDancesController(): Promise<DancesStageController | null> {
    if (this.disposed) return null;
    if (this.dancesController) return this.dancesController;
    if (!this.dancesControllerPromise) {
      const pending: Promise<DancesStageController | null> = this.loadDancesModule()
        .then(({ DancesStageController: Controller }) => {
          if (this.disposed) return null;
          const ctrl = new Controller(() => {
            if (this.disposed) return;
            const loading = ctrl.isLoading();
            if (this.state.danceLoading !== loading) {
              this.state.danceLoading = loading;
              this.emitState();
            }
            this.emitFrame();
          });
          ctrl.setFlySpeed(this.state.flySpeed);
          ctrl.setMoveMode(this.state.moveMode);
          this.dancesController = ctrl;
          return ctrl;
        })
        .catch((err) => {
          if (this.dancesControllerPromise === pending) {
            this.dancesControllerPromise = null;
          }
          throw err;
        });
      this.dancesControllerPromise = pending;
    }
    return this.dancesControllerPromise;
  }

  private async ensureAssetsController(): Promise<AssetsStageControllerApi | null> {
    if (this.disposed) return null;
    if (this.assetsController) return this.assetsController;
    if (!this.assetsControllerPromise) {
      const pending: Promise<AssetsStageControllerApi | null> = this.loadAssetsModule()
        .then((mod) => {
          if (this.disposed) return null;
          const ctrl = mod.createAssetsStageController(() => {
            if (this.disposed || this.state.domain !== "assets") return;
            const tel = ctrl.getTelemetry();
            if (this.state.assetLoading !== tel.loading) {
              this.state.assetLoading = tel.loading;
              this.emitState();
            }
            this.emitFrame();
          });
          ctrl.setFlySpeed(this.state.flySpeed);
          ctrl.setMoveMode(this.state.moveMode);
          this.assetsController = ctrl;
          return ctrl;
        })
        .catch((err) => {
          if (this.assetsControllerPromise === pending) {
            this.assetsControllerPromise = null;
          }
          throw err;
        });
      this.assetsControllerPromise = pending;
    }
    return this.assetsControllerPromise;
  }

  private async activateDomain(domain: ActiveDomainId): Promise<void> {
    const seq = ++this.domainLoadSeq;
    this.state.domain = domain;
    this.layoutDirty = true;
    this.shadowDirty = true;
    this.updateLayout();

    if (domain === "worlds") {
      this.dancesController?.unmount();
      this.assetsController?.unmount();
      this.soundstage.setStudioFloorVisible(false);
      this.soundstage.setCameraPropsVisible(false);
      this.director.group.visible = false;
      this.state.danceLoading = false;
      this.state.assetLoading = false;
      this.mountedDomain = "worlds";
      this.markDirty();
      this.emitState();
      this.emitFrame();
      return;
    }

    if (domain === "camera") {
      this.dancesController?.unmount();
      this.assetsController?.unmount();
      this.lightingRig.applyCurrentSky();
      this.soundstage.setStudioFloorVisible(true);
      this.soundstage.setCameraPropsVisible(true);
      this.director.group.visible = true;
      this.state.danceLoading = false;
      this.state.assetLoading = false;
      this.mountedDomain = "camera";
      this.markDirty();
      this.emitState();
      this.emitFrame();
      return;
    }

    this.directorDragging = false;
    this.directorPointerId = -1;
    this.soundstage.setCameraPropsVisible(false);
    this.director.group.visible = false;
    this.lightingRig.applyLightingOverride(undefined);
    this.postfx.releaseTargets();

    if (domain === "dances") {
      this.assetsController?.unmount();
      this.lightingRig.applyCurrentSky();
      this.soundstage.setStudioFloorVisible(true);
      this.state.danceLoading = true;
      this.state.assetLoading = false;
      this.emitState();

      let ctrl: DancesStageController | null;
      try {
        ctrl = await this.ensureDancesController();
      } catch {
        if (!this.disposed && seq === this.domainLoadSeq && this.state.domain === "dances") {
          this.state.danceLoading = false;
          this.emitState();
        }
        return;
      }
      if (!ctrl || this.disposed || seq !== this.domainLoadSeq || this.state.domain !== "dances") return;

      ctrl.mount(this.createDomainContext());
      ctrl.setTheme(this.state.theme);
      ctrl.setAngle(this.state.danceAngle);
      const targetDanceId = this.state.danceId;
      await ctrl.loadDance(targetDanceId);
      if (
        this.disposed ||
        seq !== this.domainLoadSeq ||
        this.state.domain !== "dances" ||
        this.state.danceId !== targetDanceId
      ) {
        return;
      }

      this.mountedDomain = "dances";
      this.state.danceId = ctrl.getDanceId();
      this.state.danceLoading = false;
      this.shadowDirty = true;
      this.markDirty();
      this.emitState();
      this.emitFrame();
      if (this.state.playing && !this.isHidden()) {
        this.scheduleTick();
      }
      return;
    }

    this.dancesController?.unmount();
    this.state.danceLoading = false;
    this.state.assetLoading = true;
    this.emitState();

    let assetsCtrl: AssetsStageControllerApi | null;
    try {
      assetsCtrl = await this.ensureAssetsController();
    } catch {
      if (!this.disposed && seq === this.domainLoadSeq && this.state.domain === "assets") {
        this.state.assetLoading = false;
        this.emitState();
      }
      return;
    }
    if (!assetsCtrl || this.disposed || seq !== this.domainLoadSeq || this.state.domain !== "assets") return;

    this.lightingRig.applyCurrentSky();
    assetsCtrl.mount(this.createDomainContext());
    this.mountedDomain = "assets";
    assetsCtrl.setTheme(this.state.theme);
    assetsCtrl.setAngle(this.state.assetAngle);
    assetsCtrl.setCutaway(this.state.assetCutaway);
    if (!this.isHidden()) {
      this.scheduleTick();
    }
    const targetAssetId = this.state.assetId;
    await assetsCtrl.loadAsset(targetAssetId);
    if (
      this.disposed ||
      seq !== this.domainLoadSeq ||
      this.state.domain !== "assets" ||
      this.state.assetId !== targetAssetId
    ) {
      return;
    }

    this.state.assetId = assetsCtrl.getTelemetry().assetId;
    this.state.assetLoading = false;
    this.shadowDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
    if (this.state.playing && !this.isHidden()) {
      this.scheduleTick();
    }
  }

  async setDomain(domain: ActiveDomainId): Promise<void> {
    if (this.disposed) return;
    if (
      this.state.domain === domain &&
      this.mountedDomain === domain &&
      !this.state.danceLoading &&
      !this.state.assetLoading
    ) {
      return;
    }
    await this.activateDomain(domain);
  }

  async selectDance(id: string): Promise<void> {
    if (this.disposed) return;
    this.state.danceId = id;
    this.state.t = 0;
    if (this.state.domain !== "dances" || this.mountedDomain !== "dances") {
      await this.activateDomain("dances");
      return;
    }
    this.state.danceLoading = true;
    this.emitState();
    const ctrl = await this.ensureDancesController();
    if (!ctrl || this.disposed || this.state.domain !== "dances" || this.state.danceId !== id) return;
    await ctrl.loadDance(id);
    if (this.disposed || this.state.domain !== "dances" || this.state.danceId !== id) return;
    this.state.danceId = ctrl.getDanceId();
    this.state.danceLoading = false;
    this.shadowDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  setDanceAngle(angle: DanceAnglePreset): void {
    this.state.danceAngle = angle;
    this.dancesController?.setAngle(angle);
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  prefetchDance(id: string): void {
    if (this.dancesController) {
      this.dancesController.prefetch(id);
    } else {
      void this.loadDanceClipModule()
        .then((m) => m.prefetchDance(id))
        .catch(() => {});
    }
  }

  async selectAsset(id: string): Promise<void> {
    if (this.disposed) return;
    const selectSeq = ++this.assetSelectSeq;
    this.state.assetId = id;
    if (this.state.domain !== "assets" || this.mountedDomain !== "assets") {
      await this.activateDomain("assets");
      return;
    }
    this.state.assetLoading = true;
    this.emitState();
    const ctrl = await this.ensureAssetsController();
    if (!ctrl || this.disposed || this.state.domain !== "assets" || selectSeq !== this.assetSelectSeq) return;
    await ctrl.loadAsset(id);
    if (this.disposed || this.state.domain !== "assets" || selectSeq !== this.assetSelectSeq) return;
    this.state.assetId = ctrl.getTelemetry().assetId;
    this.state.assetLoading = false;
    this.shadowDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  prefetchAsset(id: string): void {
    void this.loadAssetLoaderModule()
      .then((m) => m.prefetchAssetModule(id))
      .catch(() => {});
  }

  setAssetAngle(angle: AssetAnglePreset): void {
    this.state.assetAngle = angle;
    this.assetsController?.setAngle(angle);
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  setAssetCutaway(cutaway: boolean): void {
    this.state.assetCutaway = Boolean(cutaway);
    this.assetsController?.setCutaway(this.state.assetCutaway);
    this.shadowDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  private stageController() {
    if (this.state.domain === "dances") return this.dancesController;
    if (this.state.domain === "assets") return this.assetsController;
    return null;
  }

  flightPress(code: string, atSec: number): boolean {
    if (!this.stageController()?.flyPress(code, atSec)) return false;
    this.markDirty();
    return true;
  }

  flightRelease(code: string): void {
    this.dancesController?.flyRelease(code);
    this.assetsController?.flyRelease(code);
  }

  setFlySpeed(mps: number): void {
    const flySpeed = clampFlySpeed(mps);
    this.state.flySpeed = flySpeed;
    saveFlySpeed(flySpeed);
    this.dancesController?.setFlySpeed(flySpeed);
    this.assetsController?.setFlySpeed(flySpeed);
    this.emitState();
  }

  setMoveMode(mode: MoveMode): void {
    this.state.moveMode = mode;
    saveMoveMode(mode);
    this.dancesController?.setMoveMode(mode);
    this.assetsController?.setMoveMode(mode);
    this.emitState();
  }

  flightClear(): void {
    this.dancesController?.flyClear();
    this.assetsController?.flyClear();
  }

  resetStageView(): void {
    if (this.state.domain === "dances") {
      this.dancesController?.resetView();
    } else if (this.state.domain === "assets") {
      this.assetsController?.resetView();
    }
    this.markDirty();
    this.emitFrame();
  }

  selectPreset(id: PresetId | (string & {})): void {
    const preset = resolvePreset(id);
    this.activePreset = preset;
    this.state.presetId = preset.id;
    this.state.params = resolveParams(preset);
    this.state.guides = [...preset.guides];
    this.state.t = 0;
    if (!this.state.compareEnabled || this.state.compareId === preset.id) {
      this.state.compareId = resolveComparePresetId(preset, null);
    } else if (preset.compareWith && preset.compareWith !== preset.id) {
      this.state.compareId = preset.compareWith;
    }
    this.invalidateSampleCache();
    this.syncComparePreset();
    this.shadowDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  seek(t01: number): void {
    this.state.t = THREE.MathUtils.clamp(t01, 0, 1);
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  setPlaying(playing: boolean): void {
    const next = Boolean(playing);
    if (next && !this.state.loop && this.state.t >= 0.999) {
      this.state.t = 0;
      this.markDirty();
    }
    if (this.state.playing === next) {
      this.emitState();
      this.emitFrame();
      return;
    }
    this.state.playing = next;
    if (next && !this.isHidden()) {
      this.lastTickMs = 0;
      this.scheduleTick();
    } else if (!next) {
      this.stopTick();
    }
    this.emitState();
    this.emitFrame();
  }

  setLoop(loop: boolean): void {
    const next = Boolean(loop);
    if (this.state.loop === next) return;
    this.state.loop = next;
    this.emitState();
  }

  setPlaybackRate(rate: number): void {
    this.state.playbackRate = THREE.MathUtils.clamp(rate, 0.1, 4);
    this.emitState();
    this.emitFrame();
  }

  setParam(key: ParamKey, value: number): void {
    const def = PARAM_DEFS[key];
    if (!def || !Number.isFinite(value)) return;
    this.state.params[key] = THREE.MathUtils.clamp(value, def.min, def.max);
    this.invalidateSampleCache();
    this.splineDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  resetParams(): void {
    this.state.params = resolveParams(this.activePreset);
    this.invalidateSampleCache();
    this.splineDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  setViewMode(mode: ViewMode): void {
    if (this.state.viewMode === mode) return;
    this.state.viewMode = mode;
    this.layoutDirty = true;
    this.updateLayout();
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  setCompare(enabled: boolean, presetBId?: PresetId | (string & {}) | null): void {
    this.state.compareEnabled = Boolean(enabled);
    if (this.state.compareEnabled) {
      const candidate =
        presetBId !== undefined
          ? presetBId
            ? resolvePreset(presetBId).id
            : null
          : this.state.compareId;
      this.state.compareId = resolveComparePresetId(this.activePreset, candidate);
    } else if (presetBId !== undefined) {
      this.state.compareId = presetBId
        ? resolveComparePresetId(this.activePreset, resolvePreset(presetBId).id)
        : null;
    }
    this.syncComparePreset();
    this.layoutDirty = true;
    this.updateLayout();
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  setGuides(guides: readonly GuideId[]): void {
    this.state.guides = [...guides];
    this.emitState();
  }

  setTheme(_theme: ThemeMode): void {
    if (this.state.theme === "dark") return;
    this.state.theme = "dark";
    this.lightingRig.setTheme("dark");
    this.soundstage.setTheme("dark");
    this.dancesController?.setTheme("dark");
    this.assetsController?.setTheme("dark");
    this.shadowDirty = true;
    this.markDirty();
    this.emitState();
  }

  private applySkyState(nextSky: SkyState): void {
    this.state.skyPreset = nextSky.skyPreset;
    this.state.sunAzimuth = nextSky.sunAzimuth;
    this.state.sunElevation = nextSky.sunElevation;
    this.state.exposure = nextSky.exposure;
    saveSkyState(nextSky);

    this.lightingRig.setSkyState(nextSky);
    if (this.state.domain === "assets" && this.assetsController) {
      const [fogNear, fogFar] = this.lightingRig.getBaseFogRange();
      this.assetsController.syncSkyLighting(
        this.lightingRig.getKeyDirection(this.scratchKeyDir),
        this.lightingRig.getDefaultKeyPosition(this.scratchKeyPos),
        fogNear,
        fogFar,
      );
    }

    this.shadowDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
  }

  setSkyState(partial: Partial<SkyState>): void {
    if (!partial || typeof partial !== "object") return;
    const base: SkyState =
      partial.skyPreset !== undefined && isSkyPresetId(partial.skyPreset)
        ? defaultSkyStateForPreset(partial.skyPreset)
        : {
            skyPreset: this.state.skyPreset,
            sunAzimuth: this.state.sunAzimuth,
            sunElevation: this.state.sunElevation,
            exposure: this.state.exposure,
          };
    const nextSky: SkyState = {
      skyPreset: base.skyPreset,
      sunAzimuth:
        typeof partial.sunAzimuth === "number" && Number.isFinite(partial.sunAzimuth)
          ? normalizeSunAzimuth(partial.sunAzimuth)
          : base.sunAzimuth,
      sunElevation:
        typeof partial.sunElevation === "number" && Number.isFinite(partial.sunElevation)
          ? clampSunElevation(partial.sunElevation)
          : base.sunElevation,
      exposure:
        typeof partial.exposure === "number" && Number.isFinite(partial.exposure)
          ? clampExposure(partial.exposure)
          : base.exposure,
    };
    if (
      nextSky.skyPreset === this.state.skyPreset &&
      Math.abs(nextSky.sunAzimuth - this.state.sunAzimuth) < 1e-4 &&
      Math.abs(nextSky.sunElevation - this.state.sunElevation) < 1e-4 &&
      Math.abs(nextSky.exposure - this.state.exposure) < 1e-4
    ) {
      return;
    }
    this.applySkyState(nextSky);
  }

  setSkyPreset(preset: SkyPresetId): void {
    if (!isSkyPresetId(preset)) return;
    this.applySkyState(defaultSkyStateForPreset(preset));
  }

  setSunAzimuth(deg: number): void {
    if (!Number.isFinite(deg)) return;
    const sunAzimuth = normalizeSunAzimuth(deg);
    if (Math.abs(sunAzimuth - this.state.sunAzimuth) < 1e-4) return;
    this.applySkyState({
      skyPreset: this.state.skyPreset,
      sunAzimuth,
      sunElevation: this.state.sunElevation,
      exposure: this.state.exposure,
    });
  }

  setSunElevation(deg: number): void {
    if (!Number.isFinite(deg)) return;
    const sunElevation = clampSunElevation(deg);
    if (Math.abs(sunElevation - this.state.sunElevation) < 1e-4) return;
    this.applySkyState({
      skyPreset: this.state.skyPreset,
      sunAzimuth: this.state.sunAzimuth,
      sunElevation,
      exposure: this.state.exposure,
    });
  }

  setExposure(ev: number): void {
    if (!Number.isFinite(ev)) return;
    const exposure = clampExposure(ev);
    if (Math.abs(exposure - this.state.exposure) < 1e-4) return;
    this.applySkyState({
      skyPreset: this.state.skyPreset,
      sunAzimuth: this.state.sunAzimuth,
      sunElevation: this.state.sunElevation,
      exposure,
    });
  }

  resetSky(): void {
    this.applySkyState(defaultSkyStateForPreset());
  }

  tapFocus(ndcX: number, ndcY: number): number | null {
    if (this.state.domain !== "camera") return null;
    this.ensureSampleA();
    const hasCamA = this.currentLayout.cameraA.w > 0 && this.currentLayout.cameraA.h > 0;
    const aspectA = hasCamA
      ? this.currentLayout.cameraA.w / Math.max(1, this.currentLayout.cameraA.h)
      : ASPECT_16_9;
    this.applySampleToCamera(this.shotCameraA, this.sampleA, aspectA);
    this.soundstage.applySample(this.sampleA, this.shotCameraA);
    this.soundstage.group.updateMatrixWorld(true);

    this.rayNdc.set(
      THREE.MathUtils.clamp(ndcX, -1, 1),
      THREE.MathUtils.clamp(ndcY, -1, 1),
    );
    this.raycaster.setFromCamera(this.rayNdc, this.shotCameraA);
    this.raycaster.layers.set(0);
    if (!this.sampleA.hideHeroHead) {
      this.raycaster.layers.enable(3);
    }

    const hits = this.raycaster.intersectObjects(this.soundstage.raycastTargets, false);
    if (hits.length === 0) return null;

    const rawDist = hits[0]!.distance;
    const focusDef = PARAM_DEFS.focusDist;
    const clamped = THREE.MathUtils.clamp(rawDist, focusDef.min, focusDef.max);
    const rounded = Math.round(clamped * 100) / 100;
    this.state.params.focusDist = rounded;
    this.cachedDirectorPrompt = null;
    this.splineDirty = true;
    this.markDirty();
    this.emitState();
    this.emitFrame();
    return rounded;
  }

  getState(): CameraLabState {
    return {
      domain: this.state.domain,
      presetId: this.state.presetId,
      compareEnabled: this.state.compareEnabled,
      compareId: this.state.compareId,
      playing: this.state.playing,
      loop: this.state.loop,
      playbackRate: this.state.playbackRate,
      t: this.state.t,
      viewMode: this.state.viewMode,
      guides: [...this.state.guides],
      theme: this.state.theme,
      params: { ...this.state.params },
      danceId: this.state.danceId,
      danceAngle: this.state.danceAngle,
      danceLoading: this.state.danceLoading,
      assetId: this.state.assetId,
      assetAngle: this.state.assetAngle,
      assetCutaway: this.state.assetCutaway,
      assetLoading: this.state.assetLoading,
      flySpeed: this.state.flySpeed,
      moveMode: this.state.moveMode,
      skyPreset: this.state.skyPreset,
      sunAzimuth: this.state.sunAzimuth,
      sunElevation: this.state.sunElevation,
      exposure: this.state.exposure,
    };
  }

  getDirectorPrompt(): string {
    if (this.cachedDirectorPrompt === null) {
      this.cachedDirectorPrompt = this.activePreset.directorPrompt(this.state.params);
    }
    return this.cachedDirectorPrompt;
  }

  getStructuredSpec(): StructuredShotSpec {
    this.ensureSampleA();
    return {
      presetId: this.activePreset.id,
      category: this.activePreset.category,
      label: this.activePreset.label,
      t: Math.round(this.state.t * 1000) / 1000,
      durationSec: this.activePreset.durationSec,
      pos: [this.sampleA.pos[0], this.sampleA.pos[1], this.sampleA.pos[2]],
      target: [this.sampleA.target[0], this.sampleA.target[1], this.sampleA.target[2]],
      fovDeg: Math.round(this.sampleA.fov * 10) / 10,
      mm: Math.round(mmOf(this.sampleA.fov, ASPECT_16_9)),
      fstop: Math.round(this.sampleA.fstop * 10) / 10,
      focusDist: Math.round(this.sampleA.focusDist * 100) / 100,
      rollDeg: Math.round(this.sampleA.rollDeg * 10) / 10,
      speedNorm: Math.round(this.sampleA.speedNorm * 1000) / 1000,
      params: { ...this.state.params },
      directorPrompt: this.getDirectorPrompt(),
    };
  }

  private computeSpeedMs(): number {
    const dt = 0.01;
    const prevT = Math.max(0, this.state.t - dt);
    const nextT = Math.min(1, this.state.t + dt);
    const spanSec = Math.max(1e-4, (nextT - prevT) * this.activePreset.durationSec);
    this.activePreset.evaluate(prevT, this.state.params, this.speedScratchSample);
    const px0 = this.speedScratchSample.pos[0];
    const py0 = this.speedScratchSample.pos[1];
    const pz0 = this.speedScratchSample.pos[2];
    this.activePreset.evaluate(nextT, this.state.params, this.speedScratchSample);
    const distMoved = Math.hypot(
      this.speedScratchSample.pos[0] - px0,
      this.speedScratchSample.pos[1] - py0,
      this.speedScratchSample.pos[2] - pz0,
    );
    return Math.round((distMoved / spanSec) * 100) / 100;
  }

  private buildTelemetry(includeFullSpec: boolean): EngineTelemetry {
    const danceTelemetry =
      this.state.domain === "dances" && this.dancesController
        ? this.dancesController.getTelemetry(this.state.t)
        : null;
    const assetTelemetry =
      this.state.domain === "assets" && this.assetsController
        ? this.assetsController.getTelemetry()
        : null;

    if (this.state.domain !== "camera") {
      const directorPrompt = this.getDirectorPrompt();
      const telemetry: EngineTelemetry = {
        domain: this.state.domain,
        presetId: this.activePreset.id,
        compareId: null,
        t: this.state.t,
        durationSec: danceTelemetry ? danceTelemetry.durationSec : this.activePreset.durationSec,
        playing: this.state.playing,
        playbackRate: this.state.playbackRate,
        viewMode: this.state.viewMode,
        mm: Math.round(mmOf(this.sampleA.fov, ASPECT_16_9)),
        fov: Math.round(this.sampleA.fov * 10) / 10,
        fstop: Math.round(this.sampleA.fstop * 10) / 10,
        focusDist: Math.round(this.sampleA.focusDist * 100) / 100,
        distanceToSubject: 0,
        rollDeg: Math.round(this.sampleA.rollDeg * 10) / 10,
        speedMs: 0,
        speedNorm: 0,
        drawCalls: this.lastDrawCalls,
        dpr: this.currentDpr,
        fps: Math.round(this.fpsEstimate),
        directorPrompt,
        structuredSpec: includeFullSpec
          ? this.getStructuredSpec()
          : (null as unknown as StructuredShotSpec),
        compareTelemetry: null,
        danceTelemetry,
        assetTelemetry,
        layout: this.cssLayout,
      };
      if (!includeFullSpec) {
        Object.defineProperty(telemetry, "structuredSpec", {
          enumerable: true,
          configurable: true,
          get: () => this.getStructuredSpec(),
        });
      }
      return telemetry;
    }

    this.ensureSampleA();
    const distanceToSubject = Math.hypot(
      this.sampleA.pos[0] - this.sampleA.target[0],
      this.sampleA.pos[1] - this.sampleA.target[1],
      this.sampleA.pos[2] - this.sampleA.target[2],
    );
    const fovDeg = Math.round(this.sampleA.fov * 10) / 10;
    const mm = Math.round(mmOf(this.sampleA.fov, ASPECT_16_9));
    const fstop = Math.round(this.sampleA.fstop * 10) / 10;
    const focusDist = Math.round(this.sampleA.focusDist * 100) / 100;
    const rollDeg = Math.round(this.sampleA.rollDeg * 10) / 10;

    let compareTelemetry: EngineTelemetry["compareTelemetry"] = null;
    if (this.state.compareEnabled && this.comparePreset && this.compareParams) {
      this.ensureSampleB();
      const distB = Math.hypot(
        this.sampleB.pos[0] - this.sampleB.target[0],
        this.sampleB.pos[1] - this.sampleB.target[1],
        this.sampleB.pos[2] - this.sampleB.target[2],
      );
      compareTelemetry = {
        mm: Math.round(mmOf(this.sampleB.fov, ASPECT_16_9)),
        fov: Math.round(this.sampleB.fov * 10) / 10,
        fstop: Math.round(this.sampleB.fstop * 10) / 10,
        focusDist: Math.round(this.sampleB.focusDist * 100) / 100,
        distanceToSubject: Math.round(distB * 100) / 100,
        rollDeg: Math.round(this.sampleB.rollDeg * 10) / 10,
      };
    }

    const directorPrompt = this.getDirectorPrompt();
    const structuredSpec = includeFullSpec
      ? this.getStructuredSpec()
      : (null as unknown as StructuredShotSpec);
    const telemetry: EngineTelemetry = {
      domain: this.state.domain,
      presetId: this.activePreset.id,
      compareId: this.state.compareEnabled ? this.state.compareId : null,
      t: this.state.t,
      durationSec: this.activePreset.durationSec,
      playing: this.state.playing,
      playbackRate: this.state.playbackRate,
      viewMode: this.state.viewMode,
      mm,
      fov: fovDeg,
      fstop,
      focusDist,
      distanceToSubject: Math.round(distanceToSubject * 100) / 100,
      rollDeg,
      speedMs: includeFullSpec ? this.computeSpeedMs() : 0,
      speedNorm: this.sampleA.speedNorm,
      drawCalls: this.lastDrawCalls,
      dpr: this.currentDpr,
      fps: Math.round(this.fpsEstimate),
      directorPrompt,
      structuredSpec,
      compareTelemetry,
      danceTelemetry: null,
      assetTelemetry: null,
      layout: this.cssLayout,
    };
    if (!includeFullSpec) {
      Object.defineProperty(telemetry, "structuredSpec", {
        enumerable: true,
        configurable: true,
        get: () => this.getStructuredSpec(),
      });
    }
    return telemetry;
  }

  getTelemetry(): EngineTelemetry {
    return this.buildTelemetry(true);
  }

  captureDataUrl(mime = "image/png", quality?: number): string {
    if (this.disposed) {
      throw new Error("CameraLabEngine is disposed; cannot capture frame.");
    }
    if (this.isWebGLContextLost()) {
      throw new Error("WebGL context is lost; cannot capture frame.");
    }
    this.renderFrameNow();
    if (this.isWebGLContextLost()) {
      throw new Error("WebGL context is lost; cannot capture frame.");
    }
    return this.canvas.toDataURL(mime, quality);
  }

  captureFrame(opts?: {
    mime?: string;
    quality?: number;
    width?: number;
    height?: number;
  }): { dataUrl: string; width: number; height: number } {
    if (this.disposed) {
      throw new Error("CameraLabEngine is disposed; cannot capture frame.");
    }
    if (this.isWebGLContextLost()) {
      throw new Error("WebGL context is lost; cannot capture frame.");
    }
    this.renderFrameNow();
    if (this.isWebGLContextLost()) {
      throw new Error("WebGL context is lost; cannot capture frame.");
    }
    const mime = opts?.mime ?? "image/png";
    const quality = opts?.quality;
    const srcW = Math.max(1, this.canvas.width);
    const srcH = Math.max(1, this.canvas.height);
    const reqW = opts?.width && opts.width > 0 ? Math.round(opts.width) : 0;
    const reqH = opts?.height && opts.height > 0 ? Math.round(opts.height) : 0;

    if ((reqW > 0 || reqH > 0) && typeof document !== "undefined") {
      const targetW = reqW > 0 ? reqW : Math.max(1, Math.round((srcW * reqH) / srcH));
      const targetH = reqH > 0 ? reqH : Math.max(1, Math.round((srcH * reqW) / srcW));
      const offscreen = document.createElement("canvas");
      offscreen.width = targetW;
      offscreen.height = targetH;
      const ctx = offscreen.getContext("2d");
      if (ctx) {
        ctx.drawImage(this.canvas, 0, 0, targetW, targetH);
        return {
          dataUrl: offscreen.toDataURL(mime, quality),
          width: targetW,
          height: targetH,
        };
      }
    }

    return {
      dataUrl: this.canvas.toDataURL(mime, quality),
      width: srcW,
      height: srcH,
    };
  }

  subscribeFrame(cb: (telemetry: EngineTelemetry) => void): () => void {
    this.frameListeners.add(cb);
    return () => {
      this.frameListeners.delete(cb);
    };
  }

  subscribeState(cb: (state: CameraLabState) => void): () => void {
    this.stateListeners.add(cb);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopTick();
    this.unbindEvents();
    this.frameListeners.clear();
    this.stateListeners.clear();
    this.dancesController?.dispose();
    this.dancesController = null;
    this.dancesControllerPromise = null;
    this.assetsController?.dispose();
    this.assetsController = null;
    this.assetsControllerPromise = null;
    this.postfx.dispose();
    this.director.dispose();
    this.soundstage.dispose();
    this.lightingRig.dispose();
    this.renderer.dispose();
  }
}

export function createCameraLabEngine(
  canvas: HTMLCanvasElement,
  initialState?: Partial<CameraLabState>,
): CameraLabEngineApi {
  return new CameraLabEngine(canvas, initialState);
}
