import * as THREE from "three";

import type { LightingSample, ThemeMode } from "../types";
import {
  defaultSkyStateForPreset,
  type EvaluatedSkyLighting,
  kelvinToLinearColor,
  resolveSkyState,
  SkyRig,
  type SkyRigOptions,
  type SkyState,
} from "./skyRig";

const KEY_LIGHT_RADIUS = 9.2;
const RIM_LIGHT_RADIUS = 8.4;
const KEY_TARGET_Y = 1.0;
const RIM_TARGET_Y = 1.2;
const DEG2RAD = Math.PI / 180;

export class LightingRig {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly skyRig: SkyRig;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly bgColor = new THREE.Color(0x141312);
  private readonly tempColor = new THREE.Color();
  private readonly keyDirection = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
  private skyState: SkyState;
  private evaluated: EvaluatedSkyLighting;
  private baseFogNear = 28;
  private baseFogFar = 115;
  private hasOverride = false;
  private lastOverrideAz = Number.NaN;
  private lastOverrideEl = Number.NaN;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    _initialTheme: ThemeMode = "dark",
    initialSky?: Partial<SkyState>,
    isMobile = false,
    skyRigOpts?: SkyRigOptions,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.skyState = resolveSkyState(initialSky ?? defaultSkyStateForPreset());
    this.skyRig = new SkyRig(renderer, scene, skyRigOpts);

    const shadowSize = isMobile ? 1024 : 2048;

    this.keyLight = new THREE.DirectionalLight(0xfff4e2, 3.1);
    this.keyLight.target.position.set(0, KEY_TARGET_Y, 0);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.keyLight.shadow.camera.left = -6.5;
    this.keyLight.shadow.camera.right = 6.5;
    this.keyLight.shadow.camera.top = 6.5;
    this.keyLight.shadow.camera.bottom = -4.5;
    this.keyLight.shadow.camera.near = 1.0;
    this.keyLight.shadow.camera.far = 26.0;
    this.keyLight.shadow.normalBias = 0.022;
    this.keyLight.shadow.bias = -0.0002;
    this.keyLight.shadow.radius = 2.0;

    this.hemiLight = new THREE.HemisphereLight(0xa6ccf0, 0x544c42, 0.95);

    this.rimLight = new THREE.DirectionalLight(0xc8e0ff, 0.75);
    this.rimLight.target.position.set(0, RIM_TARGET_Y, 0);
    this.rimLight.castShadow = false;

    scene.add(this.keyLight);
    scene.add(this.keyLight.target);
    scene.add(this.hemiLight);
    scene.add(this.rimLight);
    scene.add(this.rimLight.target);

    this.evaluated = this.applySkyInternal(this.skyState);
  }

  private applySkyInternal(nextSky: SkyState): EvaluatedSkyLighting {
    const ev = this.skyRig.apply(nextSky);
    this.evaluated = ev;
    this.keyDirection.copy(ev.keyDir);
    this.baseFogNear = ev.fogNear;
    this.baseFogFar = ev.fogFar;

    this.renderer.toneMappingExposure = ev.exposure;

    this.bgColor.copy(ev.backgroundColor);
    this.scene.background = this.bgColor;

    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(ev.fogColor);
      this.scene.fog.near = ev.fogNear;
      this.scene.fog.far = ev.fogFar;
    } else {
      this.scene.fog = new THREE.Fog(ev.fogColor.getHex(), ev.fogNear, ev.fogFar);
    }

    this.keyLight.target.position.set(0, KEY_TARGET_Y, 0);
    this.keyLight.target.updateMatrixWorld();
    this.keyLight.position.set(
      ev.keyDir.x * KEY_LIGHT_RADIUS,
      ev.keyDir.y * KEY_LIGHT_RADIUS + KEY_TARGET_Y,
      ev.keyDir.z * KEY_LIGHT_RADIUS,
    );
    this.keyLight.color.copy(ev.keyColor);
    this.keyLight.intensity = ev.keyIntensity;

    this.hemiLight.color.copy(ev.hemiSky);
    this.hemiLight.groundColor.copy(ev.hemiGround);
    this.hemiLight.intensity = ev.hemiIntensity;

    this.rimLight.target.position.set(0, RIM_TARGET_Y, 0);
    this.rimLight.target.updateMatrixWorld();
    this.rimLight.position.set(
      ev.rimDir.x * RIM_LIGHT_RADIUS,
      ev.rimDir.y * RIM_LIGHT_RADIUS + RIM_TARGET_Y,
      ev.rimDir.z * RIM_LIGHT_RADIUS,
    );
    this.rimLight.color.copy(ev.rimColor);
    this.rimLight.intensity = ev.rimIntensity;

    return ev;
  }

  setSkyState(nextSky: SkyState): boolean {
    const prevDirX = this.keyDirection.x;
    const prevDirY = this.keyDirection.y;
    const prevDirZ = this.keyDirection.z;
    this.skyState = resolveSkyState(nextSky);
    this.hasOverride = false;
    this.lastOverrideAz = Number.NaN;
    this.lastOverrideEl = Number.NaN;
    this.applySkyInternal(this.skyState);
    return (
      Math.abs(this.keyDirection.x - prevDirX) > 1e-4 ||
      Math.abs(this.keyDirection.y - prevDirY) > 1e-4 ||
      Math.abs(this.keyDirection.z - prevDirZ) > 1e-4
    );
  }

  applyCurrentSky(): boolean {
    return this.setSkyState(this.skyState);
  }

  handleContextRestored(): void {
    this.skyRig.invalidateEnvironment();
    this.hasOverride = false;
    this.lastOverrideAz = Number.NaN;
    this.lastOverrideEl = Number.NaN;
    this.applySkyInternal(this.skyState);
  }

  getSkyState(): SkyState {
    return { ...this.skyState };
  }

  getKeyDirection(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.keyDirection);
  }

  getDefaultKeyPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(
      this.keyDirection.x * KEY_LIGHT_RADIUS,
      this.keyDirection.y * KEY_LIGHT_RADIUS + KEY_TARGET_Y,
      this.keyDirection.z * KEY_LIGHT_RADIUS,
    );
  }

  getBaseFogRange(): readonly [number, number] {
    return [this.baseFogNear, this.baseFogFar];
  }

  setTheme(_theme: ThemeMode): void {
    if (this.skyState.skyPreset === "studio") {
      this.applySkyInternal(this.skyState);
    }
  }

  applyLightingOverride(override?: LightingSample): boolean {
    if (this.skyState.skyPreset !== "studio") {
      if (this.hasOverride) {
        this.hasOverride = false;
        this.lastOverrideAz = Number.NaN;
        this.lastOverrideEl = Number.NaN;
        this.applySkyInternal(this.skyState);
        return true;
      }
      return false;
    }

    if (!override) {
      if (!this.hasOverride) return false;
      this.hasOverride = false;
      this.lastOverrideAz = Number.NaN;
      this.lastOverrideEl = Number.NaN;
      this.applySkyInternal(this.skyState);
      return true;
    }

    const azDeg = override.keyAzimuthDeg ?? this.skyState.sunAzimuth;
    const elDeg = THREE.MathUtils.clamp(override.keyElevationDeg ?? this.skyState.sunElevation, 5, 88);
    const posChanged =
      !this.hasOverride || azDeg !== this.lastOverrideAz || elDeg !== this.lastOverrideEl;
    this.hasOverride = true;
    if (posChanged) {
      this.lastOverrideAz = azDeg;
      this.lastOverrideEl = elDeg;
      const az = azDeg * DEG2RAD;
      const el = elDeg * DEG2RAD;
      const cosEl = Math.cos(el);
      this.keyDirection.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
      this.keyLight.position.set(
        this.keyDirection.x * KEY_LIGHT_RADIUS,
        this.keyDirection.y * KEY_LIGHT_RADIUS + KEY_TARGET_Y,
        this.keyDirection.z * KEY_LIGHT_RADIUS,
      );
    }

    const keyInt = override.keyIntensity ?? this.evaluated.keyIntensity;
    this.keyLight.intensity = keyInt;
    if (override.fillRatio !== undefined) {
      this.hemiLight.intensity = Math.max(0.05, keyInt * override.fillRatio);
    }
    if (override.rimIntensity !== undefined) {
      this.rimLight.intensity = override.rimIntensity;
    }
    if (override.kelvin !== undefined) {
      this.keyLight.color.copy(kelvinToLinearColor(override.kelvin, this.tempColor));
    } else {
      this.keyLight.color.copy(this.evaluated.keyColor);
    }
    return posChanged;
  }

  dispose(): void {
    this.skyRig.dispose();
    this.keyLight.shadow.map?.depthTexture?.dispose();
    this.keyLight.shadow.map?.dispose();
    this.keyLight.dispose();
    this.hemiLight.dispose();
    this.rimLight.dispose();
    this.scene.remove(
      this.keyLight,
      this.keyLight.target,
      this.hemiLight,
      this.rimLight,
      this.rimLight.target,
    );
  }
}
