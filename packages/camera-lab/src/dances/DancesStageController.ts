import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import type {
  DanceAnglePreset,
  DanceMeta,
  DanceTelemetry,
  StageDomainContext,
  StageDomainController,
} from "../domains/types";
import {
  attachStageMouseLook,
  createStageFlight,
  createStageGround,
  FLY_SPEED,
  type MoveMode,
  prefersTouchOrbit,
  STAGE_FOV,
  vectorTelemetry,
} from "../engine/stageFlight";
import type { ThemeMode } from "../types";
import { DanceMannequin } from "./DanceMannequin";
import { DANCE_BY_ID, DEFAULT_DANCE_ID } from "./catalog.generated";
import { DanceClipLoader, prefetchDance } from "./clipLoader";
import { DANCE_BONE_NAMES } from "./skeletonSpec";

interface AngleCameraSpec {
  yawDeg: number;
  pitchDeg: number;
  distance: number;
  targetY: number;
}

const ANGLE_PRESETS: Record<DanceAnglePreset, AngleCameraSpec> = {
  front: { yawDeg: 0, pitchDeg: 8, distance: 3.1, targetY: 0.95 },
  "three-quarter": { yawDeg: 32, pitchDeg: 12, distance: 3.2, targetY: 0.95 },
  side: { yawDeg: 88, pitchDeg: 8, distance: 3.1, targetY: 0.95 },
  full: { yawDeg: 20, pitchDeg: 16, distance: 4.1, targetY: 0.88 },
};

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export class DancesStageController implements StageDomainController {
  private readonly stageGroup = new THREE.Group();
  private readonly mannequin = new DanceMannequin();
  private readonly mixer = new THREE.AnimationMixer(this.mannequin.root);
  private readonly camera = new THREE.PerspectiveCamera(STAGE_FOV, 16 / 9, 0.1, 80);
  private readonly controls: OrbitControls;
  private readonly flight = createStageFlight();
  private detachMouseLook: (() => void) | null = null;
  private flySpeed: number = FLY_SPEED.start;
  private readonly ground = createStageGround();
  private readonly clipLoader = new DanceClipLoader();

  private readonly turntableRingMat: THREE.MeshBasicMaterial;
  private readonly turntableInnerMat: THREE.MeshBasicMaterial;
  private readonly turntableGeos: THREE.BufferGeometry[] = [];
  private readonly offsetScratch = new THREE.Vector3();

  private ctx: StageDomainContext | null = null;
  private activeMeta: DanceMeta = DANCE_BY_ID[DEFAULT_DANCE_ID]!;
  private activeAction: THREE.AnimationAction | null = null;
  private anglePreset: DanceAnglePreset = "three-quarter";
  private lastT01 = 0;
  private lastAppliedT01 = -1;
  private lastAppliedAction: THREE.AnimationAction | null = null;
  private loading = false;
  private error: string | null = null;
  private lastDrawCalls = 0;
  private loadSeq = 0;
  private controlsConnected = false;
  private updatingControls = false;
  private disposed = false;

  private readonly onStateChange?: () => void;

  constructor(onStateChange?: () => void) {
    this.onStateChange = onStateChange;

    this.stageGroup.name = "DancesStageGroup";
    this.stageGroup.add(this.mannequin.root);

    const outerRingGeo = new THREE.RingGeometry(0.96, 0.99, 64);
    outerRingGeo.rotateX(-Math.PI / 2);
    const innerRingGeo = new THREE.RingGeometry(0.46, 0.475, 48);
    innerRingGeo.rotateX(-Math.PI / 2);
    this.turntableGeos.push(outerRingGeo, innerRingGeo);

    this.turntableRingMat = new THREE.MeshBasicMaterial({
      color: 0x3aa99f,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    });
    this.turntableInnerMat = new THREE.MeshBasicMaterial({
      color: 0x3aa99f,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
    });

    const outerMesh = new THREE.Mesh(outerRingGeo, this.turntableRingMat);
    outerMesh.position.y = 0.003;
    const innerMesh = new THREE.Mesh(innerRingGeo, this.turntableInnerMat);
    innerMesh.position.y = 0.003;
    this.stageGroup.add(outerMesh, innerMesh);

    this.controls = new OrbitControls(this.camera);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 7.0;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.addEventListener("change", () => {
      if (!this.updatingControls) {
        this.ctx?.markDirty();
      }
    });

    this.applyAnglePreset("three-quarter");
  }

  private readonly onCanvasDblClick = (): void => {
    this.resetView();
  };

  private readonly onCanvasContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  getDurationSec(): number {
    return this.activeMeta.durationSec;
  }

  getDanceId(): string {
    return this.activeMeta.id;
  }

  isLoading(): boolean {
    return this.loading;
  }

  mount(ctx: StageDomainContext): void {
    if (this.disposed) return;
    if (this.ctx === ctx) return;
    this.unmount();

    this.ctx = ctx;
    ctx.setStudioFloorVisible(true);
    ctx.scene.add(this.stageGroup);
    this.setTheme(ctx.theme);
    if (prefersTouchOrbit()) {
      this.controls.connect(ctx.canvas);
      this.controlsConnected = true;
      this.controls.enabled = true;
    } else {
      this.detachMouseLook = attachStageMouseLook(ctx.canvas, this.camera, this.controls.target, () =>
        ctx.markDirty(),
      );
    }
    ctx.canvas.addEventListener("dblclick", this.onCanvasDblClick);
    ctx.canvas.addEventListener("contextmenu", this.onCanvasContextMenu);
    this.lastAppliedT01 = -1;
    ctx.invalidateShadow?.();
    ctx.markDirty();
  }

  unmount(): void {
    const prev = this.ctx;
    this.ctx = null;
    this.flight.clear(true);
    this.detachMouseLook?.();
    this.detachMouseLook = null;
    this.loadSeq++;
    this.clipLoader.abortActive();
    this.loading = false;
    this.controls.enabled = false;
    if (this.controlsConnected) {
      this.controls.disconnect();
      this.controlsConnected = false;
    }
    if (prev) {
      prev.canvas.removeEventListener("dblclick", this.onCanvasDblClick);
      prev.canvas.removeEventListener("contextmenu", this.onCanvasContextMenu);
      prev.scene.remove(this.stageGroup);
    }
  }

  setAngle(angle: DanceAnglePreset): void {
    this.anglePreset = angle;
    this.applyAnglePreset(angle);
    this.ctx?.markDirty();
  }

  flyPress(code: string, atSec: number): boolean {
    return this.ctx !== null && this.flight.press(code, atSec);
  }

  flyRelease(code: string): void {
    this.flight.release(code);
  }

  flyClear(): void {
    this.flight.clear();
  }

  setFlySpeed(mps: number): void {
    this.flySpeed = mps;
  }

  setMoveMode(mode: MoveMode): void {
    this.flight.setMode(mode);
    this.ctx?.markDirty();
  }

  resetView(): void {
    this.applyAnglePreset(this.anglePreset);
    this.ctx?.markDirty();
  }

  private applyAnglePreset(angle: DanceAnglePreset): void {
    const spec = ANGLE_PRESETS[angle] ?? ANGLE_PRESETS["three-quarter"];
    const yaw = spec.yawDeg * DEG2RAD;
    const pitch = spec.pitchDeg * DEG2RAD;
    const cosPitch = Math.cos(pitch);

    this.controls.target.set(0, spec.targetY, 0);
    this.camera.position.set(
      Math.sin(yaw) * cosPitch * spec.distance,
      spec.targetY + Math.sin(pitch) * spec.distance,
      Math.cos(yaw) * cosPitch * spec.distance,
    );
    this.camera.lookAt(this.controls.target);
    this.flight.hover();

    this.updatingControls = true;
    this.controls.update(0);
    this.updatingControls = false;
  }

  async loadDance(id: string): Promise<void> {
    const meta = DANCE_BY_ID[id] ?? DANCE_BY_ID[DEFAULT_DANCE_ID]!;
    const seq = ++this.loadSeq;
    this.activeMeta = meta;
    this.loading = true;
    this.error = null;
    this.onStateChange?.();
    this.ctx?.markDirty();

    try {
      const { clip } = await this.clipLoader.load(meta.id);
      if (this.disposed || seq !== this.loadSeq) return;

      this.mixer.stopAllAction();
      if (this.activeAction) {
        this.mixer.uncacheAction(this.activeAction.getClip(), this.mannequin.root);
        this.activeAction = null;
      }
      this.mannequin.resetToBindPose();

      const action = this.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      this.activeAction = action;
      this.lastAppliedT01 = -1;
      this.lastAppliedAction = null;
      this.syncTime(this.lastT01);

      this.loading = false;
      this.error = null;
      this.onStateChange?.();
      this.ctx?.invalidateShadow?.();
      this.ctx?.markDirty();
    } catch (err: unknown) {
      if (this.disposed || seq !== this.loadSeq) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      this.loading = false;
      this.error = err instanceof Error ? err.message : "Failed to load dance clip";
      this.onStateChange?.();
      this.ctx?.markDirty();
    }
  }

  prefetch(id: string): void {
    prefetchDance(id);
  }

  setTheme(theme: ThemeMode): void {
    this.mannequin.setTheme(theme);
    if (theme === "dark") {
      this.turntableRingMat.color.setHex(0x3aa99f);
      this.turntableRingMat.opacity = 0.42;
      this.turntableInnerMat.color.setHex(0x3aa99f);
      this.turntableInnerMat.opacity = 0.2;
    } else {
      this.turntableRingMat.color.setHex(0x1c6c66);
      this.turntableRingMat.opacity = 0.36;
      this.turntableInnerMat.color.setHex(0x1c6c66);
      this.turntableInnerMat.opacity = 0.16;
    }
    this.ctx?.markDirty();
  }

  syncTime(t01: number): void {
    const clamped = THREE.MathUtils.clamp(t01, 0, 1);
    this.lastT01 = clamped;
    if (!this.activeAction) return;
    if (this.lastAppliedT01 === clamped && this.lastAppliedAction === this.activeAction) {
      return;
    }
    this.lastAppliedT01 = clamped;
    this.lastAppliedAction = this.activeAction;
    this.mixer.setTime(clamped * this.activeMeta.durationSec);
    this.ctx?.invalidateShadow?.();
  }

  update(elapsedMs: number, t01: number, _playing: boolean): boolean {
    this.syncTime(t01);
    const dtSec = Math.min(0.05, Math.max(0.001, elapsedMs / 1000));
    const flew = this.flight.step(
      dtSec,
      this.flySpeed,
      this.camera,
      this.controls.target,
      this.ground.below,
    );
    this.updatingControls = true;
    const moved = this.controlsConnected && this.controls.update(dtSec);
    this.updatingControls = false;
    return moved || flew;
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    widthPx: number,
    heightPx: number,
    _dpr: number,
  ): void {
    const safeW = Math.max(2, Math.round(widthPx));
    const safeH = Math.max(2, Math.round(heightPx));
    const nextAspect = safeW / Math.max(1, safeH);
    if (Math.abs(this.camera.aspect - nextAspect) > 1e-4) {
      this.camera.aspect = nextAspect;
      this.camera.updateProjectionMatrix();
    }

    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, safeW, safeH);
    renderer.clearDepth();
    renderer.render(scene, this.camera);
    this.lastDrawCalls = renderer.info.render.calls;
  }

  getTelemetry(t01: number): DanceTelemetry {
    this.offsetScratch.subVectors(this.camera.position, this.controls.target);
    const dist = Math.max(0.001, this.offsetScratch.length());
    const yawDeg = Math.atan2(this.offsetScratch.x, this.offsetScratch.z) * RAD2DEG;
    const pitchDeg = Math.asin(THREE.MathUtils.clamp(this.offsetScratch.y / dist, -1, 1)) * RAD2DEG;

    return {
      danceId: this.activeMeta.id,
      title: this.activeMeta.title,
      tier: this.activeMeta.tier,
      bpm: this.activeMeta.bpm ?? null,
      angle: this.anglePreset,
      t: t01,
      durationSec: this.activeMeta.durationSec,
      loading: this.loading,
      error: this.error,
      frames: this.activeMeta.frames,
      fps: this.activeMeta.fps,
      boneCount: DANCE_BONE_NAMES.length,
      cacheSize: this.clipLoader.cacheSize,
      drawCalls: this.lastDrawCalls,
      cameraYawDeg: Math.round(yawDeg * 10) / 10,
      cameraPitchDeg: Math.round(pitchDeg * 10) / 10,
      cameraDistance: Math.round(dist * 100) / 100,
      cameraPosition: vectorTelemetry(this.camera.position),
      cameraTarget: vectorTelemetry(this.controls.target),
      flying: this.flight.flying(),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unmount();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mannequin.root);
    this.mannequin.dispose();
    this.clipLoader.dispose();
    for (const geo of this.turntableGeos) {
      geo.dispose();
    }
    this.turntableRingMat.dispose();
    this.turntableInnerMat.dispose();
  }
}
