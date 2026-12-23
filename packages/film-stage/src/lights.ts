import { KernelSize } from "postprocessing";
import * as THREE from "three";
import { GodraysPass, type GodraysPassParams, GodraysUpsampleQuality } from "three-good-godrays";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { UltraHDRLoader } from "three/addons/loaders/UltraHDRLoader.js";

import { getCachedGoboTexture } from "./gobo";
import { linkedTogether } from "./programs";
import { withSharedShadows } from "./shadow-frame";
import {
  DEFAULT_LIGHTS,
  type FogMode,
  type GodraysState,
  type LightsState,
  type PracticalInput,
  practicalIntensityAt,
  type PracticalKind,
  type PracticalState,
  type Vec3,
} from "./lights-meta";
import {
  createPhysicalSkyDome,
  createSkyDome,
  createVolumetricCloudDome,
  type PhysicalSkyDomeOptions,
  type SkyDomeOptions,
  type VolumetricCloudDomeOptions,
} from "./sky";

export * from "./gobo";
export * from "./lights-meta";
export { withSharedShadows };

export type Vec3Like = Vec3 | THREE.Vector3;

export interface LightingRigOptions {
  target?: Vec3;
  distance?: number;
  shadowExtent?: number;
  shadowMapSize?: number;
  practicalShadowMapSize?: number;
}

export interface PracticalHandle {
  kind: PracticalKind;
  light: THREE.PointLight | THREE.SpotLight | THREE.RectAreaLight;
  target?: THREE.Object3D;
}

export function isShadowPractical(
  handle: PracticalHandle | undefined,
): handle is PracticalHandle & { light: THREE.PointLight | THREE.SpotLight } {
  return Boolean(handle && handle.kind !== "area");
}

export interface LightingRig {
  scene: THREE.Scene;
  defaultTarget: Vec3;
  distance: number;
  shadowExtent: number;
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  rim: THREE.DirectionalLight;
  hemisphere: THREE.HemisphereLight;
  ambient: THREE.AmbientLight;
  practicals: Map<string, PracticalHandle>;
  dispose: () => void;
}

interface InternalFogInput {
  mode: FogMode;
  color: THREE.ColorRepresentation;
  near: number;
  far: number;
  density: number;
}

type PracticalBucketKey = `${PracticalKind}:${0 | 1}`;

const PRACTICAL_POOL_CHUNK = 4;

const practicalBucketKey = (kind: PracticalKind, castShadow: boolean): PracticalBucketKey =>
  `${kind}:${kind !== "area" && castShadow ? 1 : 0}`;

interface InternalLightingRig extends LightingRig {
  _practicalPool?: Map<PracticalBucketKey, PracticalHandle[]>;
  _practicalShadowMapSize?: number;
  _syncBg?: (bg: THREE.ColorRepresentation | null) => void;
  _syncEnvIntensity?: (value: number | undefined) => void;
  _syncExposure?: (
    value: number | undefined,
    opts?: { renderer?: THREE.WebGLRenderer; setExposure?: (exposure: number) => void },
  ) => void;
  _syncFog?: (fog: InternalFogInput) => void;
  _syncShadow?: (extent: number, near?: number, far?: number, keyDistance?: number) => void;
  _keyWindowGiven?: boolean;
  _ownsShadowWindow?: () => boolean;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const degToRad = (d: number): number => (d * Math.PI) / 180;
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const nonNegFinite = (v: number | undefined, fallback = 0): number =>
  Math.max(0, finiteOr(v, fallback));

const _focus = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _away = new THREE.Vector3();
const radianSpots = new Set<string>();

function warnRadianSpot(id: string, angle: number | undefined): void {
  if (angle === undefined || !(angle > 0 && angle < 3) || radianSpots.has(id)) return;
  radianSpots.add(id);
  console.warn(
    `practical "${id}": angle is in degrees from the cone's axis, so ${angle} is a pinprick of light. If you meant ${angle} radians, write ${Math.round(THREE.MathUtils.radToDeg(angle))}`,
  );
}

function writeVec3(out: THREE.Vector3, v: Vec3Like): THREE.Vector3 {
  if (v instanceof THREE.Vector3) {
    return out.set(finiteOr(v.x, 0), finiteOr(v.y, 0), finiteOr(v.z, 0));
  }
  return out.set(finiteOr(v[0], 0), finiteOr(v[1], 0), finiteOr(v[2], 0));
}

function placeDirectional(
  light: THREE.DirectionalLight,
  target: Vec3,
  azimuthDeg: number,
  elevationDeg: number,
  distance: number,
): void {
  const az = degToRad(finiteOr(azimuthDeg, 0));
  const el = degToRad(clamp(finiteOr(elevationDeg, 45), -89.9, 89.9));
  const dist = Math.max(0.01, finiteOr(distance, 18));
  const cosEl = Math.cos(el);
  light.position.set(
    target[0] + cosEl * Math.sin(az) * dist,
    target[1] + Math.sin(el) * dist,
    target[2] + cosEl * Math.cos(az) * dist,
  );
  light.target.position.set(target[0], target[1], target[2]);
  light.target.updateMatrixWorld();
  light.updateMatrixWorld();
}

function placeDirectionalBySpec(
  light: THREE.DirectionalLight,
  focus: THREE.Vector3,
  spec: {
    from?: Vec3Like;
    dir?: Vec3Like;
    azimuth?: number;
    elevation?: number;
    distance?: number;
  },
  fallbackAzimuth: number,
  fallbackElevation: number,
  fallbackDistance: number,
): void {
  if (spec.from) {
    writeVec3(_dir, spec.from);
    light.position.copy(focus).add(_dir);
    light.target.position.copy(focus);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
    return;
  }
  if (spec.dir) {
    writeVec3(_dir, spec.dir);
    if (_dir.lengthSq() > 1e-12) _dir.normalize();
    else _dir.set(0, 1, 0);
    const dist = Math.max(0.01, finiteOr(spec.distance, fallbackDistance));
    light.position.copy(focus).addScaledVector(_dir, dist);
    light.target.position.copy(focus);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
    return;
  }
  placeDirectional(
    light,
    [focus.x, focus.y, focus.z],
    finiteOr(spec.azimuth, fallbackAzimuth),
    finiteOr(spec.elevation, fallbackElevation),
    finiteOr(spec.distance, fallbackDistance),
  );
}

export function computeDirectionalShadowBias(
  extent: number,
  mapSize: number,
  near: number,
  far: number,
): { bias: number; normalBias: number } {
  const safeExtent = Math.max(0.25, Number.isFinite(extent) ? extent : 12);
  const safeMapSize = Math.max(64, Number.isFinite(mapSize) ? mapSize : 2048);
  const depthRange = Math.max(1, (Number.isFinite(far) ? far : 54) - (Number.isFinite(near) ? near : 0.5));
  const texel = (2 * safeExtent) / safeMapSize;
  const macro = safeExtent <= 2;
  return {
    bias: macro
      ? -clamp((safeExtent < 1 ? 0.0002 : 0.0005) / depthRange, 0.000005, 0.00005)
      : -clamp(0.025 / depthRange, 0.00008, 0.0012),
    normalBias: clamp(1.25 * texel, macro ? 0.0002 : 0.001, 0.08),
  };
}

function configureDirectionalShadow(
  light: THREE.DirectionalLight,
  extent: number,
  mapSize: number,
  far: number,
): void {
  light.shadow.mapSize.set(mapSize, mapSize);
  light.shadow.camera.left = -extent;
  light.shadow.camera.right = extent;
  light.shadow.camera.top = extent;
  light.shadow.camera.bottom = -extent;
  light.shadow.camera.near = 0.5;
  light.shadow.camera.far = far;
  const { bias, normalBias } = computeDirectionalShadowBias(extent, mapSize, 0.5, far);
  light.shadow.bias = bias;
  light.shadow.normalBias = normalBias;
  light.shadow.radius = DEFAULT_LIGHTS.key.shadowRadius;
}

export function createLightingRig(scene: THREE.Scene, opts: LightingRigOptions = {}): LightingRig {
  const defaultTarget: Vec3 = opts.target ? [...opts.target] : [0, 1.5, 0];
  const distance = opts.distance ?? 18;
  const shadowExtent = opts.shadowExtent ?? 12;
  const shadowMapSize = opts.shadowMapSize ?? 2048;
  const practicalShadowMapSize =
    typeof opts.practicalShadowMapSize === "number" && Number.isFinite(opts.practicalShadowMapSize)
      ? Math.max(64, Math.round(opts.practicalShadowMapSize))
      : undefined;
  const defaultNear = 0.5;
  const defaultFar = distance * 3;

  const key = new THREE.DirectionalLight(0xfff4e4, 2.4);
  key.castShadow = true;
  configureDirectionalShadow(key, shadowExtent, shadowMapSize, defaultFar);

  const fill = new THREE.DirectionalLight(0xc9dcf2, 0.9);
  const rim = new THREE.DirectionalLight(0xe8f0ff, 1.5);
  const hemisphere = new THREE.HemisphereLight(0xdfe6f0, 0x3a3026, 0.45);
  const ambient = new THREE.AmbientLight(0xdfe6f0, 0);

  scene.add(key, key.target, fill, fill.target, rim, rim.target, hemisphere, ambient);

  const practicals = new Map<string, PracticalHandle>();
  const practicalPool = new Map<PracticalBucketKey, PracticalHandle[]>();
  const initialFog = scene.fog;
  let savedBg: THREE.Scene["background"] = null;
  let ownedBg: THREE.Color | null = null;
  let savedEnvIntensity: number | null = null;
  let ownedEnvIntensity: number | null = null;
  let savedExposure: number | null = null;
  let ownedExposure: number | null = null;
  let exposureRenderer: THREE.WebGLRenderer | null = null;
  let exposureSetter: ((exposure: number) => void) | null = null;
  let ownedFog: THREE.Fog | THREE.FogExp2 | null = null;
  let activeExtent = shadowExtent;
  let activeNear = defaultNear;
  let activeFar = defaultFar;
  let disposed = false;

  const rig: InternalLightingRig = {
    scene,
    defaultTarget,
    distance,
    shadowExtent,
    key,
    fill,
    rim,
    hemisphere,
    ambient,
    practicals,
    _practicalPool: practicalPool,
    _practicalShadowMapSize: practicalShadowMapSize,
    _syncBg(bg: THREE.ColorRepresentation | null) {
      if (bg !== null) {
        if (!ownedBg) {
          savedBg = scene.background;
          ownedBg = new THREE.Color(bg);
        } else {
          if (scene.background !== ownedBg) savedBg = scene.background;
          ownedBg.set(bg);
        }
        scene.background = ownedBg;
      } else if (ownedBg) {
        if (scene.background === ownedBg) scene.background = savedBg;
        ownedBg = null;
        savedBg = null;
      }
    },
    _syncEnvIntensity(value: number | undefined) {
      if (value !== undefined) {
        const next = nonNegFinite(value, 1);
        if (ownedEnvIntensity === null) {
          savedEnvIntensity = scene.environmentIntensity;
        } else if (scene.environmentIntensity !== ownedEnvIntensity) {
          savedEnvIntensity = scene.environmentIntensity;
        }
        ownedEnvIntensity = next;
        scene.environmentIntensity = next;
      } else if (ownedEnvIntensity !== null) {
        if (scene.environmentIntensity === ownedEnvIntensity && savedEnvIntensity !== null) {
          scene.environmentIntensity = savedEnvIntensity;
        }
        ownedEnvIntensity = null;
        savedEnvIntensity = null;
      }
    },
    _syncExposure(
      value: number | undefined,
      expOpts?: { renderer?: THREE.WebGLRenderer; setExposure?: (exposure: number) => void },
    ) {
      const targetRenderer = expOpts?.renderer ?? exposureRenderer;
      const targetSetter = expOpts?.setExposure ?? exposureSetter;
      if (value !== undefined) {
        if (!targetSetter && !targetRenderer) return;
        const next = clamp(nonNegFinite(value, DEFAULT_LIGHTS.exposure), 0, 16);
        if (ownedExposure === null) {
          savedExposure = targetRenderer ? targetRenderer.toneMappingExposure : DEFAULT_LIGHTS.exposure;
        } else if (targetRenderer && targetRenderer.toneMappingExposure !== ownedExposure) {
          savedExposure = targetRenderer.toneMappingExposure;
        }
        ownedExposure = next;
        exposureRenderer = targetRenderer ?? null;
        exposureSetter = targetSetter ?? null;
        if (targetSetter) targetSetter(next);
        else if (targetRenderer) targetRenderer.toneMappingExposure = next;
      } else if (ownedExposure !== null) {
        const restore = savedExposure ?? DEFAULT_LIGHTS.exposure;
        const untouched = !targetRenderer || targetRenderer.toneMappingExposure === ownedExposure;
        if (untouched) {
          if (targetSetter) targetSetter(restore);
          else if (targetRenderer) targetRenderer.toneMappingExposure = restore;
        }
        ownedExposure = null;
        savedExposure = null;
        exposureRenderer = null;
        exposureSetter = null;
      }
    },
    _syncFog(fog: InternalFogInput) {
      if (fog.mode === "none") {
        if (ownedFog instanceof THREE.Fog) {
          ownedFog.near = 1e9;
          ownedFog.far = 1e10;
          scene.fog = ownedFog;
        } else if (ownedFog instanceof THREE.FogExp2) {
          ownedFog.density = 0;
          scene.fog = ownedFog;
        } else {
          scene.fog = null;
        }
        return;
      }
      if (fog.mode === "linear") {
        const fogNear = nonNegFinite(fog.near, DEFAULT_LIGHTS.fog.near);
        const fogFar = Math.max(fogNear + 0.01, nonNegFinite(fog.far, DEFAULT_LIGHTS.fog.far));
        if (ownedFog instanceof THREE.Fog) {
          ownedFog.color.set(fog.color);
          ownedFog.near = fogNear;
          ownedFog.far = fogFar;
          if (scene.fog !== ownedFog) scene.fog = ownedFog;
        } else {
          ownedFog = new THREE.Fog(fog.color, fogNear, fogFar);
          scene.fog = ownedFog;
        }
        return;
      }
      const density = nonNegFinite(fog.density, DEFAULT_LIGHTS.fog.density);
      if (ownedFog instanceof THREE.FogExp2) {
        ownedFog.color.set(fog.color);
        ownedFog.density = density;
        if (scene.fog !== ownedFog) scene.fog = ownedFog;
      } else {
        ownedFog = new THREE.FogExp2(fog.color, density);
        scene.fog = ownedFog;
      }
    },
    _ownsShadowWindow: () =>
      opts.shadowExtent === undefined &&
      !rig._keyWindowGiven &&
      key.shadow.camera.right === activeExtent,
    _syncShadow(extent: number, near?: number, far?: number, keyDistance?: number) {
      const safeExtent = Number.isFinite(extent) ? extent : shadowExtent;
      const nextExtent = Math.max(0.25, safeExtent);
      const safeNear = near !== undefined && Number.isFinite(near) ? near : defaultNear;
      const nextNear = Math.max(0.05, safeNear);
      const safeKeyDist =
        keyDistance !== undefined && Number.isFinite(keyDistance) ? keyDistance : 0;
      const fallbackFar = Math.max(defaultFar, safeKeyDist + nextExtent * 2, nextExtent * 4);
      const safeFar = far !== undefined && Number.isFinite(far) ? far : fallbackFar;
      const nextFar = Math.max(nextNear + 1, safeFar);
      if (nextExtent === activeExtent && nextNear === activeNear && nextFar === activeFar) return;
      activeExtent = nextExtent;
      activeNear = nextNear;
      activeFar = nextFar;
      const cam = key.shadow.camera;
      cam.left = -nextExtent;
      cam.right = nextExtent;
      cam.top = nextExtent;
      cam.bottom = -nextExtent;
      cam.near = nextNear;
      cam.far = nextFar;
      cam.updateProjectionMatrix();
      const { bias, normalBias } = computeDirectionalShadowBias(
        nextExtent,
        shadowMapSize,
        nextNear,
        nextFar,
      );
      key.shadow.bias = bias;
      key.shadow.normalBias = normalBias;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const disposePractical = (handle: PracticalHandle) => {
        scene.remove(handle.light);
        if (handle.target) scene.remove(handle.target);
        if (handle.kind !== "area") {
          disposeShadowTargets((handle.light as THREE.PointLight | THREE.SpotLight).shadow);
        }
        handle.light.dispose();
      };
      for (const handle of practicals.values()) disposePractical(handle);
      practicals.clear();
      for (const bucket of practicalPool.values()) {
        for (const handle of bucket) disposePractical(handle);
      }
      practicalPool.clear();
      disposeShadowTargets(key.shadow);
      key.dispose();
      fill.dispose();
      rim.dispose();
      hemisphere.dispose();
      ambient.dispose();
      scene.remove(key, key.target, fill, fill.target, rim, rim.target, hemisphere, ambient);
      if (ownedBg && scene.background === ownedBg) scene.background = savedBg;
      if (
        ownedEnvIntensity !== null &&
        scene.environmentIntensity === ownedEnvIntensity &&
        savedEnvIntensity !== null
      ) {
        scene.environmentIntensity = savedEnvIntensity;
      }
      if (ownedExposure !== null) {
        const restore = savedExposure ?? DEFAULT_LIGHTS.exposure;
        const untouched = !exposureRenderer || exposureRenderer.toneMappingExposure === ownedExposure;
        if (untouched) {
          if (exposureSetter) exposureSetter(restore);
          else if (exposureRenderer) exposureRenderer.toneMappingExposure = restore;
        }
      }
      scene.fog = initialFog;
      ownedBg = null;
      savedBg = null;
      ownedEnvIntensity = null;
      savedEnvIntensity = null;
      ownedExposure = null;
      savedExposure = null;
      exposureRenderer = null;
      exposureSetter = null;
      ownedFog = null;
    },
  };
  return rig;
}

function disposeShadowTargets(shadow: THREE.LightShadow): void {
  const shadowWithPass = shadow as THREE.LightShadow & {
    mapPass?: THREE.WebGLRenderTarget | null;
  };
  if (shadow.map) {
    if (shadow.map.depthTexture) {
      shadow.map.depthTexture.dispose();
      shadow.map.depthTexture = null;
    }
    shadow.map.dispose();
    shadow.map = null;
  }
  if (shadowWithPass.mapPass) {
    if (shadowWithPass.mapPass.depthTexture) {
      shadowWithPass.mapPass.depthTexture.dispose();
      shadowWithPass.mapPass.depthTexture = null;
    }
    shadowWithPass.mapPass.dispose();
    shadowWithPass.mapPass = null;
  }
}

function retirePractical(
  practicals: Map<string, PracticalHandle>,
  pool: Map<PracticalBucketKey, PracticalHandle[]>,
  id: string,
): void {
  const existing = practicals.get(id);
  if (!existing) return;
  existing.light.name = "";
  existing.light.visible = existing.kind !== "area" && !existing.light.castShadow;
  existing.light.intensity = 0;
  if (existing.kind !== "area") {
    const shadowLight = existing.light as THREE.PointLight | THREE.SpotLight;
    shadowLight.shadow.intensity = 0;
    shadowLight.shadow.autoUpdate = false;
    shadowLight.shadow.needsUpdate = false;
    disposeShadowTargets(shadowLight.shadow);
    if (existing.kind === "spot") {
      (shadowLight as THREE.SpotLight).map = null;
    }
  }
  const key = practicalBucketKey(existing.kind, existing.light.castShadow);
  let bucket = pool.get(key);
  if (!bucket) {
    bucket = [];
    pool.set(key, bucket);
  }
  bucket.push(existing);
  practicals.delete(id);
}

function ensureRectAreaLightUniforms(): void {
  if (!rectAreaLightReady) {
    RectAreaLightUniformsLib.init();
    rectAreaLightReady = true;
  }
}

function allocatePractical(
  scene: THREE.Scene,
  kind: PracticalKind,
  wantsShadow: boolean,
  defaultShadowMapSize = 1024,
): PracticalHandle {
  if (kind === "area") {
    ensureRectAreaLightUniforms();
    const area = new THREE.RectAreaLight(0xffffff, 0, 2, 2);
    area.visible = false;
    scene.add(area);
    return { kind: "area", light: area };
  }
  let handle: PracticalHandle;
  if (kind === "spot") {
    const spot = new THREE.SpotLight(0xffffff, 0, 0, degToRad(45));
    scene.add(spot, spot.target);
    handle = { kind: "spot", light: spot, target: spot.target };
  } else {
    const point = new THREE.PointLight(0xffffff, 0, 0, 2);
    scene.add(point);
    handle = { kind: "point", light: point };
  }
  const shadowLight = handle.light as THREE.PointLight | THREE.SpotLight;
  shadowLight.visible = true;
  shadowLight.intensity = 0;
  shadowLight.castShadow = wantsShadow;
  shadowLight.shadow.mapSize.set(defaultShadowMapSize, defaultShadowMapSize);
  shadowLight.shadow.bias = -0.0004;
  shadowLight.shadow.normalBias = 0.004;
  shadowLight.shadow.intensity = 0;
  shadowLight.shadow.autoUpdate = false;
  shadowLight.shadow.needsUpdate = false;
  return handle;
}

function syncPracticals(
  rig: LightingRig,
  items: readonly (PracticalState | PracticalInput)[],
  t: number,
): void {
  const { scene, practicals } = rig;
  const internal = rig as InternalLightingRig;
  const pool = (internal._practicalPool ??= new Map<PracticalBucketKey, PracticalHandle[]>());
  if (items.length === 0) {
    if (practicals.size > 0) {
      for (const id of Array.from(practicals.keys())) retirePractical(practicals, pool, id);
    }
    return;
  }

  const wantedBuckets = new Map<string, PracticalBucketKey>();
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    wantedBuckets.set(p.id, practicalBucketKey(p.kind, p.castShadow === true));
  }
  for (const [id, handle] of Array.from(practicals.entries())) {
    const nextBucket = wantedBuckets.get(id);
    if (!nextBucket || practicalBucketKey(handle.kind, handle.light.castShadow) !== nextBucket) {
      retirePractical(practicals, pool, id);
    }
  }

  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    const wantsShadow = p.kind !== "area" && p.castShadow === true;
    const bucketKey = practicalBucketKey(p.kind, wantsShadow);
    let handle = practicals.get(p.id);
    if (handle && practicalBucketKey(handle.kind, handle.light.castShadow) !== bucketKey) {
      retirePractical(practicals, pool, p.id);
      handle = undefined;
    }
    const pDistance = nonNegFinite(p.distance);
    const pDecay = nonNegFinite(p.decay, 2);
    const pAngle = degToRad(clamp(finiteOr(p.angle, 45), 1, 89));
    const pPenumbra = clamp(finiteOr(p.penumbra, 0.3), 0, 1);
    if (!handle) {
      handle = pool.get(bucketKey)?.pop();
      if (!handle) {
        const initMapSize = internal._practicalShadowMapSize ?? 1024;
        handle = allocatePractical(scene, p.kind, wantsShadow, initMapSize);
        const chunk = wantsShadow ? 1 : PRACTICAL_POOL_CHUNK;
        if (chunk > 1) {
          let bucket = pool.get(bucketKey);
          if (!bucket) {
            bucket = [];
            pool.set(bucketKey, bucket);
          }
          for (let extra = 1; extra < chunk; extra++) {
            bucket.push(allocatePractical(scene, p.kind, wantsShadow, initMapSize));
          }
        }
      }
      practicals.set(p.id, handle);
    }

    handle.light.name = p.id;
    handle.light.visible = true;
    handle.light.color.set(p.color);
    writeVec3(handle.light.position, p.at);
    const nextIntensity = nonNegFinite(practicalIntensityAt(p as PracticalState, t, i));
    handle.light.intensity = nextIntensity;

    if (handle.kind === "area") {
      const area = handle.light as THREE.RectAreaLight;
      area.width = Math.max(0.01, finiteOr(p.width, 2));
      area.height = Math.max(0.01, finiteOr(p.height, 2));
      if (p.target) {
        writeVec3(_dir, p.target);
        if (_dir.distanceToSquared(area.position) < 1e-8) {
          _dir.set(area.position.x, area.position.y - 1, area.position.z);
        }
      } else {
        _dir.set(area.position.x, area.position.y - 1, area.position.z);
      }
      area.lookAt(_dir);
      area.updateMatrixWorld();
      continue;
    }

    const shadowLight = handle.light as THREE.PointLight | THREE.SpotLight;
    shadowLight.distance = pDistance;
    shadowLight.decay = pDecay;
    shadowLight.castShadow = wantsShadow;
    const explicitMapSize =
      typeof p.shadowMapSize === "number" && Number.isFinite(p.shadowMapSize)
        ? Math.max(64, Math.round(p.shadowMapSize))
        : internal._practicalShadowMapSize !== undefined
          ? Math.max(64, Math.round(internal._practicalShadowMapSize))
          : null;
    if (
      explicitMapSize !== null &&
      (shadowLight.shadow.mapSize.x !== explicitMapSize ||
        shadowLight.shadow.mapSize.y !== explicitMapSize)
    ) {
      shadowLight.shadow.mapSize.set(explicitMapSize, explicitMapSize);
      disposeShadowTargets(shadowLight.shadow);
    }
    shadowLight.shadow.bias = finiteOr(p.shadowBias, -0.0004);
    shadowLight.shadow.normalBias = nonNegFinite(p.shadowNormalBias, 0.004);
    shadowLight.shadow.radius = nonNegFinite(p.shadowRadius, 1);
    const activeShadow = wantsShadow && nextIntensity > 1e-4;
    shadowLight.shadow.intensity = activeShadow ? 1 : 0;
    shadowLight.shadow.autoUpdate = activeShadow;
    shadowLight.shadow.needsUpdate = activeShadow;

    if (handle.kind === "spot") {
      const spot = shadowLight as THREE.SpotLight;
      warnRadianSpot(p.id, p.angle);
      spot.angle = pAngle;
      spot.penumbra = pPenumbra;
      spot.map = p.gobo ? getCachedGoboTexture(p.gobo) : null;
      if (p.target) writeVec3(spot.target.position, p.target);
      else spot.target.position.set(spot.position.x, 0, spot.position.z);
      spot.target.updateMatrixWorld();
    }
  }
}

export interface ApplyLightingRigOptions {
  renderer?: THREE.WebGLRenderer;
  setExposure?: (exposure: number) => void;
  preserveEnvironmentIntensity?: boolean;
}

export function applyLightingRig(
  rig: LightingRig,
  sample: LightsState,
  t = 0,
  opts: ApplyLightingRigOptions = {},
): void {
  const internal = rig as InternalLightingRig;
  const target: Vec3 = sample.target ?? rig.defaultTarget;

  const keyIntensity = sample.key.enabled ? nonNegFinite(sample.key.intensity) : 0;
  const keyShadow = sample.key.enabled && sample.key.castShadow && keyIntensity > 1e-4;
  rig.key.visible = true;
  rig.key.color.set(sample.key.color);
  rig.key.intensity = keyIntensity;
  rig.key.castShadow = true;
  rig.key.shadow.intensity = keyShadow ? 1 : 0;
  rig.key.shadow.autoUpdate = keyShadow;
  rig.key.shadow.needsUpdate = keyShadow;
  rig.key.shadow.radius = nonNegFinite(sample.key.shadowRadius, DEFAULT_LIGHTS.key.shadowRadius);
  placeDirectional(rig.key, target, sample.key.azimuth, sample.key.elevation, rig.distance);
  internal._keyWindowGiven = sample.key.shadowExtent !== undefined;
  internal._syncShadow?.(sample.key.shadowExtent ?? rig.shadowExtent);

  const negScale = sample.fill.negativeFill ? 0.15 : 1;
  const bounceScale = sample.fill.negativeFill ? 0.45 : 1;
  rig.fill.visible = true;
  rig.fill.color.set(sample.fill.color);
  rig.fill.intensity = sample.fill.enabled ? nonNegFinite(sample.fill.intensity) * negScale : 0;
  placeDirectional(rig.fill, target, sample.fill.azimuth, sample.fill.elevation, rig.distance);

  rig.rim.visible = true;
  rig.rim.color.set(sample.rim.color);
  rig.rim.intensity = sample.rim.enabled ? nonNegFinite(sample.rim.intensity) : 0;
  placeDirectional(rig.rim, target, sample.rim.azimuth, sample.rim.elevation, rig.distance);

  const ambientLevel = nonNegFinite(sample.world.ambientIntensity);
  rig.hemisphere.color.set(sample.world.skyColor);
  rig.hemisphere.groundColor.set(sample.world.groundColor);
  rig.hemisphere.intensity = ambientLevel * bounceScale;
  rig.ambient.color.set(sample.world.skyColor);
  rig.ambient.intensity = 0;
  if (!opts.preserveEnvironmentIntensity) {
    internal._syncEnvIntensity?.(sample.world.environmentIntensity);
  }

  internal._syncBg?.(sample.world.background);
  internal._syncFog?.(sample.fog);
  syncPracticals(rig, sample.practicals, t);
  if (opts.setExposure || opts.renderer) {
    internal._syncExposure?.(sample.exposure, opts);
  }
}

export function resizeShadowWindow(rig: LightingRig, extent: number, far: number): boolean {
  const internal = rig as InternalLightingRig;
  if (!internal._ownsShadowWindow?.()) return false;
  internal._syncShadow?.(extent, undefined, far);
  return true;
}

export interface SetKeySpec {
  enabled?: boolean;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  dir?: Vec3Like;
  from?: Vec3Like;
  azimuth?: number;
  elevation?: number;
  distance?: number;
  castShadow?: boolean;
  shadowExtent?: number;
  shadowRadius?: number;
  shadowNear?: number;
  shadowFar?: number;
}

export interface SetFillSpec {
  enabled?: boolean;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  dir?: Vec3Like;
  from?: Vec3Like;
  azimuth?: number;
  elevation?: number;
  distance?: number;
  negativeFill?: boolean;
}

export interface SetHemiSpec {
  sky?: THREE.ColorRepresentation;
  ground?: THREE.ColorRepresentation;
  intensity?: number;
  ambientIntensity?: number;
}

export type RimMode = "directional" | "camera-back";

export interface SetRimSpec {
  enabled?: boolean;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  mode?: RimMode;
  distance?: number;
  height?: number;
  dir?: Vec3Like;
  from?: Vec3Like;
  azimuth?: number;
  elevation?: number;
}

export interface SetFogSpec {
  mode?: FogMode;
  color?: THREE.ColorRepresentation;
  near?: number;
  far?: number;
  density?: number;
}

export interface SetLightSpec {
  exposure?: number;
  key?: SetKeySpec;
  fill?: SetFillSpec;
  hemi?: SetHemiSpec;
  rim?: SetRimSpec;
  rimMode?: RimMode;
  fog?: SetFogSpec | null;
  background?: THREE.ColorRepresentation | null;
  environment?: THREE.Texture | null;
  environmentIntensity?: number;
  practicals?: (PracticalState | PracticalInput)[];
  godrays?: Partial<GodraysState>;
  t?: number;
}

export interface ApplySetLightOptions {
  t?: number;
  godrays?: GodraysHandle;
  renderer?: THREE.WebGLRenderer;
  setExposure?: (exposure: number) => void;
}

export function applySetLight(
  rig: LightingRig,
  spec: SetLightSpec,
  focus: Vec3Like = rig.defaultTarget,
  eye?: Vec3Like,
  opts: ApplySetLightOptions = {},
): GodraysState {
  const internal = rig as InternalLightingRig;
  writeVec3(_focus, focus);

  const keyIntensityRaw = nonNegFinite(spec.key?.intensity, DEFAULT_LIGHTS.key.intensity);
  const keyEnabled = spec.key?.enabled ?? keyIntensityRaw > 0;
  const keyIntensity = keyEnabled ? keyIntensityRaw : 0;
  const keyShadow = keyEnabled && (spec.key?.castShadow ?? true) && keyIntensity > 1e-4;
  rig.key.visible = true;
  rig.key.color.set(spec.key?.color ?? DEFAULT_LIGHTS.key.color);
  rig.key.intensity = keyIntensity;
  rig.key.castShadow = true;
  rig.key.shadow.intensity = keyShadow ? 1 : 0;
  rig.key.shadow.autoUpdate = keyShadow;
  rig.key.shadow.needsUpdate = keyShadow;
  rig.key.shadow.radius = nonNegFinite(spec.key?.shadowRadius, DEFAULT_LIGHTS.key.shadowRadius);
  placeDirectionalBySpec(
    rig.key,
    _focus,
    spec.key ?? {},
    DEFAULT_LIGHTS.key.azimuth,
    DEFAULT_LIGHTS.key.elevation,
    rig.distance,
  );
  const keyDist = rig.key.position.distanceTo(rig.key.target.position);
  internal._keyWindowGiven = [
    spec.key?.shadowExtent,
    spec.key?.shadowNear,
    spec.key?.shadowFar,
  ].some((v) => v !== undefined);
  internal._syncShadow?.(
    spec.key?.shadowExtent ?? rig.shadowExtent,
    spec.key?.shadowNear,
    spec.key?.shadowFar,
    keyDist,
  );

  if (spec.fill) {
    const fillIntensityRaw = nonNegFinite(spec.fill.intensity, DEFAULT_LIGHTS.fill.intensity);
    const fillEnabled = spec.fill.enabled ?? fillIntensityRaw > 0;
    const negScale = spec.fill.negativeFill ? 0.15 : 1;
    rig.fill.visible = true;
    rig.fill.color.set(spec.fill.color ?? DEFAULT_LIGHTS.fill.color);
    rig.fill.intensity = fillEnabled ? fillIntensityRaw * negScale : 0;
    placeDirectionalBySpec(
      rig.fill,
      _focus,
      spec.fill,
      DEFAULT_LIGHTS.fill.azimuth,
      DEFAULT_LIGHTS.fill.elevation,
      rig.distance,
    );
  } else {
    rig.fill.visible = true;
    rig.fill.intensity = 0;
  }

  const bounceScale = spec.fill?.negativeFill ? 0.45 : 1;
  const skyColor = spec.hemi?.sky ?? DEFAULT_LIGHTS.world.skyColor;
  const groundColor = spec.hemi?.ground ?? DEFAULT_LIGHTS.world.groundColor;
  rig.hemisphere.color.set(skyColor);
  rig.hemisphere.groundColor.set(groundColor);
  rig.hemisphere.intensity = nonNegFinite(spec.hemi?.intensity, 0.45) * bounceScale;
  rig.ambient.color.set(skyColor);
  rig.ambient.intensity = nonNegFinite(spec.hemi?.ambientIntensity, 0) * bounceScale;

  const rimMode = spec.rim?.mode ?? spec.rimMode ?? "directional";
  const hasRim = spec.rim !== undefined || spec.rimMode !== undefined;
  const rimIntensityRaw = nonNegFinite(
    spec.rim?.intensity,
    hasRim ? DEFAULT_LIGHTS.rim.intensity : 0,
  );
  const rimEnabled = hasRim && (spec.rim?.enabled ?? rimIntensityRaw > 0);
  rig.rim.visible = true;
  rig.rim.color.set(spec.rim?.color ?? DEFAULT_LIGHTS.rim.color);
  rig.rim.intensity = rimEnabled ? rimIntensityRaw : 0;
  if (rimMode === "camera-back" && eye) {
    writeVec3(_eye, eye);
    _away.copy(_focus).sub(_eye);
    _away.y = 0;
    if (_away.lengthSq() > 1e-10) _away.normalize();
    else _away.set(0, 0, -1);
    const rimDist = Math.max(0.01, finiteOr(spec.rim?.distance, 20));
    const rimHeight = finiteOr(spec.rim?.height, 5);
    rig.rim.position.copy(_focus).addScaledVector(_away, rimDist);
    rig.rim.position.y += rimHeight;
    rig.rim.target.position.copy(_focus);
    rig.rim.target.updateMatrixWorld();
  } else {
    placeDirectionalBySpec(
      rig.rim,
      _focus,
      spec.rim ?? {},
      DEFAULT_LIGHTS.rim.azimuth,
      DEFAULT_LIGHTS.rim.elevation,
      rig.distance,
    );
  }

  if (spec.environment !== undefined) rig.scene.environment = spec.environment;
  if (spec.environmentIntensity !== undefined && Number.isFinite(spec.environmentIntensity)) {
    internal._syncEnvIntensity?.(spec.environmentIntensity);
  } else {
    internal._syncEnvIntensity?.(undefined);
  }

  internal._syncBg?.(spec.background ?? null);

  if (spec.fog) {
    const mode: FogMode = spec.fog.mode ?? (spec.fog.density !== undefined ? "exp2" : "linear");
    internal._syncFog?.({
      mode,
      color: spec.fog.color ?? DEFAULT_LIGHTS.fog.color,
      near: spec.fog.near ?? DEFAULT_LIGHTS.fog.near,
      far: spec.fog.far ?? DEFAULT_LIGHTS.fog.far,
      density: spec.fog.density ?? DEFAULT_LIGHTS.fog.density,
    });
  } else {
    internal._syncFog?.({ ...DEFAULT_LIGHTS.fog, mode: "none" });
  }

  syncPracticals(rig, spec.practicals ?? [], opts.t ?? spec.t ?? 0);
  internal._syncExposure?.(spec.exposure, opts);

  const godraysState: GodraysState = { ...DEFAULT_LIGHTS.godrays, ...spec.godrays };
  opts.godrays?.update(godraysState, `#${rig.key.color.getHexString()}`);
  return godraysState;
}

export interface GodraysHandle {
  supported: boolean;
  pass: GodraysPass | null;
  update: (state: GodraysState, fallbackColor?: string) => void;
  dispose: () => void;
}

export interface GodraysOptions {
  gammaCorrection?: boolean;
  resolutionScale?: number;
  upsampleQuality?: GodraysUpsampleQuality;
}

function blurKernelFromRadius(edgeRadius: number): KernelSize {
  if (edgeRadius <= 0.75) return KernelSize.VERY_SMALL;
  if (edgeRadius <= 1.5) return KernelSize.SMALL;
  if (edgeRadius <= 2.5) return KernelSize.MEDIUM;
  if (edgeRadius <= 4) return KernelSize.LARGE;
  return KernelSize.VERY_LARGE;
}

function computeGodraysValues(state: GodraysState, fallbackColor: string) {
  const weight = Math.max(0, state.weight);
  const density = Math.max(0, state.density * weight);
  const maxDensity = clamp(state.maxDensity * weight, 0, 0.999);
  const distanceAttenuation = Math.max(0, state.edgeStrength);
  const raymarchSteps = clamp(Math.round(state.raymarchSteps), 4, 240);
  const colorHex = state.color ?? fallbackColor;
  const kernel: KernelSize | false = state.blur ? blurKernelFromRadius(state.edgeRadius) : false;
  const variance = kernel !== false ? clamp(state.edgeRadius * 0.05, 0.02, 0.5) : 0;
  const key = `${density}|${maxDensity}|${distanceAttenuation}|${raymarchSteps}|${colorHex}|${kernel}|${variance}`;
  return {
    key,
    kernel,
    density,
    maxDensity,
    distanceAttenuation,
    raymarchSteps,
    colorHex,
    variance,
  };
}

export function createGodraysPass(
  light: THREE.Light | null | undefined,
  camera: THREE.Camera | null | undefined,
  opts: GodraysOptions & { enabled?: boolean } = {},
): GodraysHandle {
  const supportedLight =
    !!light &&
    ((light as THREE.DirectionalLight).isDirectionalLight ||
      (light as THREE.PointLight).isPointLight) &&
    !!(light as THREE.DirectionalLight).shadow;
  const supportedCam = !!camera && (camera as THREE.PerspectiveCamera).isPerspectiveCamera;

  if (!supportedLight || !supportedCam) {
    return { supported: false, pass: null, update() {}, dispose() {} };
  }

  const typedLight = light as THREE.DirectionalLight | THREE.PointLight;
  const gammaCorrection = opts.gammaCorrection ?? false;
  const resolutionScale = opts.resolutionScale ?? 0.5;
  const upsampleQuality = opts.upsampleQuality ?? GodraysUpsampleQuality.LOW;

  let pass: GodraysPass | null = null;
  type GodraysInternals = {
    lastWidth?: number;
    lastHeight?: number;
    godraysRenderTarget?: THREE.WebGLRenderTarget | null;
    blurRenderTarget?: THREE.WebGLRenderTarget | null;
    maybeInitBlur?: (input: THREE.Texture) => void;
    blurPass?: { dispose?: () => void } | null;
    illumPass?: {
      shadowMapSet?: boolean;
      needsDepthCopy?: boolean;
      originalShadowMap?: THREE.Texture | null;
      depthCopyTarget?: {
        depthTexture?: { dispose?: () => void } | null;
        dispose?: () => void;
      } | null;
    } | null;
    compositorPass?: {
      fullscreenMaterial?: {
        uniforms?: {
          godrays?: { value: THREE.Texture | null };
        };
      };
      depthCopyTarget?: {
        width?: number;
        height?: number;
        depthTexture?: { dispose?: () => void } | null;
        dispose?: () => void;
      } | null;
      maybeInitDepthCopyTarget?: (width: number, height: number) => void;
    } | null;
  };
  const stripDepthFromRt = (rt: THREE.WebGLRenderTarget | null | undefined) => {
    if (!rt) return;
    if (rt.depthBuffer || rt.stencilBuffer) {
      rt.depthBuffer = false;
      rt.stencilBuffer = false;
      rt.dispose();
    }
  };
  const releaseDepthCopy = (internal: GodraysInternals) => {
    if (!internal.illumPass) return;
    const rt = internal.illumPass.depthCopyTarget;
    if (rt) {
      rt.depthTexture?.dispose?.();
      rt.dispose?.();
      internal.illumPass.depthCopyTarget = null;
    }
    internal.illumPass.shadowMapSet = false;
    internal.illumPass.needsDepthCopy = false;
    internal.illumPass.originalShadowMap = null;
  };
  let lastWidth = 1;
  let lastHeight = 1;
  let targetsReleased = opts.enabled === false;
  let origSetSize: ((width: number, height: number) => void) | null = null;
  const restoreTargets = () => {
    if (!targetsReleased || !origSetSize) return;
    targetsReleased = false;
    origSetSize(lastWidth, lastHeight);
  };
  const releaseTargets = (internal: GodraysInternals) => {
    targetsReleased = true;
    releaseDepthCopy(internal);
    if (internal.compositorPass?.depthCopyTarget) {
      internal.compositorPass.depthCopyTarget.depthTexture?.dispose?.();
      internal.compositorPass.depthCopyTarget.dispose?.();
      internal.compositorPass.depthCopyTarget = null;
    }
    if (internal.blurRenderTarget) {
      internal.blurRenderTarget.depthTexture?.dispose?.();
      internal.blurRenderTarget.dispose();
      internal.blurRenderTarget = null;
    }
    if (internal.godraysRenderTarget) {
      const compGodrays = internal.compositorPass?.fullscreenMaterial?.uniforms?.godrays;
      if (compGodrays) compGodrays.value = internal.godraysRenderTarget.texture;
      if (
        internal.godraysRenderTarget.width !== 1 ||
        internal.godraysRenderTarget.height !== 1
      ) {
        internal.godraysRenderTarget.setSize(1, 1);
      } else {
        internal.godraysRenderTarget.dispose();
      }
    }
  };

  try {
    pass = new GodraysPass(typedLight, camera as THREE.PerspectiveCamera, {
      gammaCorrection,
      resolutionScale,
      upsampleQuality,
      raymarchSteps: 60,
    });
    const internal = pass as unknown as GodraysInternals;
    stripDepthFromRt(internal.godraysRenderTarget);
    if (typeof internal.maybeInitBlur === "function") {
      const origInitBlur = internal.maybeInitBlur.bind(pass);
      internal.maybeInitBlur = (input: THREE.Texture) => {
        origInitBlur(input);
        stripDepthFromRt(internal.blurRenderTarget);
      };
    }
    if (typeof internal.compositorPass?.maybeInitDepthCopyTarget === "function") {
      const origInitDepthCopy = internal.compositorPass.maybeInitDepthCopyTarget.bind(
        internal.compositorPass,
      );
      internal.compositorPass.maybeInitDepthCopyTarget = (width: number, height: number) => {
        const existing = internal.compositorPass?.depthCopyTarget;
        if (existing && (existing.width !== width || existing.height !== height)) {
          existing.depthTexture?.dispose?.();
        }
        origInitDepthCopy(width, height);
      };
    }
    origSetSize = pass.setSize.bind(pass);
    pass.setSize = (width: number, height: number) => {
      lastWidth = Math.max(1, Math.floor(width));
      lastHeight = Math.max(1, Math.floor(height));
      const compDepthCopy = internal.compositorPass?.depthCopyTarget;
      if (
        compDepthCopy &&
        (compDepthCopy.width !== lastWidth || compDepthCopy.height !== lastHeight)
      ) {
        compDepthCopy.depthTexture?.dispose?.();
        compDepthCopy.dispose?.();
        internal.compositorPass!.depthCopyTarget = null;
      }
      if (targetsReleased) {
        internal.lastWidth = lastWidth;
        internal.lastHeight = lastHeight;
        return;
      }
      origSetSize!(lastWidth, lastHeight);
    };
    const origRender = pass.render.bind(pass);
    pass.render = (renderer, inputBuffer, outputBuffer, deltaTime, stencilTest) => {
      if (targetsReleased) restoreTargets();
      origRender(renderer, inputBuffer, outputBuffer, deltaTime, stencilTest);
    };
    if (opts.enabled === false) pass.enabled = false;
  } catch {
    return { supported: false, pass: null, update() {}, dispose() {} };
  }

  let lastKey = "";
  let lastKernel: KernelSize | false | undefined = undefined;

  return {
    supported: true,
    get pass() {
      return pass;
    },
    update(state: GodraysState, fallbackColor = "#ffffff") {
      if (!pass) return;
      const active = Boolean(
        state.enabled &&
        typedLight.visible &&
        typedLight.castShadow &&
        typedLight.shadow.intensity > 0 &&
        typedLight.intensity > 0 &&
        state.weight > 0 &&
        state.density > 0,
      );
      pass.enabled = active;
      if (!active) {
        releaseTargets(pass as unknown as GodraysInternals);
        return;
      }
      restoreTargets();
      const illumUniforms = (
        pass as unknown as {
          illumPass?: {
            material?: {
              uniforms?: {
                lightCameraNear?: { value: number };
                lightCameraFar?: { value: number };
              };
            };
          };
        }
      ).illumPass?.material?.uniforms;
      const shadowCam = typedLight.shadow?.camera as { near?: number; far?: number } | undefined;
      if (illumUniforms && shadowCam) {
        if (illumUniforms.lightCameraNear && typeof shadowCam.near === "number") {
          illumUniforms.lightCameraNear.value = shadowCam.near;
        }
        if (illumUniforms.lightCameraFar && typeof shadowCam.far === "number") {
          illumUniforms.lightCameraFar.value = shadowCam.far;
        }
      }
      const next = computeGodraysValues(state, fallbackColor);
      if (next.key === lastKey) return;
      const params: Partial<GodraysPassParams> = {
        density: next.density,
        maxDensity: next.maxDensity,
        distanceAttenuation: next.distanceAttenuation,
        raymarchSteps: next.raymarchSteps,
        color: new THREE.Color(next.colorHex),
        blur: next.kernel !== false ? { kernelSize: next.kernel, variance: next.variance } : false,
        gammaCorrection,
        resolutionScale,
        upsampleQuality,
      };
      try {
        // three-good-godrays@0.12.2 disposes blurPass on setParams without clearing the field.
        if (lastKernel !== next.kernel) {
          const internal = pass as unknown as {
            blurPass?: { dispose?: () => void } | null;
          };
          internal.blurPass?.dispose?.();
          internal.blurPass = null;
        }
        pass.setParams(params);
        lastKey = next.key;
        lastKernel = next.kernel;
      } catch {
        pass.enabled = false;
        releaseTargets(pass as unknown as GodraysInternals);
      }
    },
    dispose() {
      if (!pass) return;
      const internal = pass as unknown as {
        blurRenderTarget?: {
          depthTexture?: { dispose?: () => void } | null;
          dispose?: () => void;
        } | null;
        illumPass?: {
          depthCopyTarget?: {
            depthTexture?: { dispose?: () => void } | null;
            dispose?: () => void;
          } | null;
        } | null;
        compositorPass?: {
          depthCopyTarget?: {
            depthTexture?: { dispose?: () => void } | null;
            dispose?: () => void;
          } | null;
        } | null;
      };
      const disposeRt = (
        rt:
          | { depthTexture?: { dispose?: () => void } | null; dispose?: () => void }
          | null
          | undefined,
      ) => {
        if (!rt) return;
        rt.depthTexture?.dispose?.();
        rt.dispose?.();
      };
      try {
        disposeRt(internal.blurRenderTarget);
        internal.blurRenderTarget = null;
        if (internal.illumPass) {
          disposeRt(internal.illumPass.depthCopyTarget);
          internal.illumPass.depthCopyTarget = null;
        }
        if (internal.compositorPass) {
          disposeRt(internal.compositorPass.depthCopyTarget);
          internal.compositorPass.depthCopyTarget = null;
        }
        pass.dispose();
      } finally {
        pass = null;
        lastKey = "";
        lastKernel = undefined;
      }
    },
  };
}

export type ProceduralEnvironmentPreset =
  | "studio"
  | "outdoor"
  | "night"
  | "interior-warm"
  | "golden-hour"
  | "overcast"
  | "neon-night"
  | "indoor-cool"
  | "underwater"
  | "space"
  | "arctic"
  | "dark-stage"
  | "explainer-teal";
export type EnvironmentPreset = ProceduralEnvironmentPreset | "room";

export interface EnvironmentPanelSpec {
  size: [number, number];
  at: Vec3;
  look: Vec3;
  color: THREE.ColorRepresentation;
  gain?: number;
}

export interface EnvironmentSpec {
  bg: THREE.ColorRepresentation;
  ground?: THREE.ColorRepresentation | null;
  panels: readonly EnvironmentPanelSpec[];
}

export const ENVIRONMENT_PRESETS: Record<ProceduralEnvironmentPreset, EnvironmentSpec> = {
  studio: {
    bg: 0x9aa9b4,
    ground: 0x2e343a,
    panels: [
      { size: [8, 8], at: [0, 6, 0], look: [0, 0, 0], color: 0xffffff, gain: 3.2 },
      { size: [3, 6], at: [-6, 2, 2], look: [0, 1, 0], color: 0xf4f8ff, gain: 1.6 },
      { size: [3, 6], at: [6, 2, -2], look: [0, 1, 0], color: 0xfff5e8, gain: 1.3 },
    ],
  },
  outdoor: {
    bg: 0x89b7e8,
    ground: 0x454a3c,
    panels: [
      { size: [6, 6], at: [5, 8, 4], look: [0, 0, 0], color: 0xfff5dc, gain: 4.5 },
      { size: [10, 6], at: [-6, 4, -4], look: [0, 1, 0], color: 0xc2dfff, gain: 1.4 },
      { size: [8, 4], at: [0, 2, -7], look: [0, 1, 0], color: 0xe6f2ff, gain: 1.1 },
    ],
  },
  night: {
    bg: 0x162033,
    ground: 0x0d1018,
    panels: [
      { size: [6, 6], at: [-4, 7, 3], look: [0, 0, 0], color: 0x7ca6e0, gain: 1.6 },
      { size: [3, 5], at: [6, 2, 2], look: [0, 1, 0], color: 0xffb36b, gain: 1.2 },
      { size: [4, 4], at: [0, 3, -6], look: [0, 1, 0], color: 0x3b5a8a, gain: 0.9 },
    ],
  },
  "interior-warm": {
    bg: 0x4a382b,
    ground: 0x261c15,
    panels: [
      { size: [7, 7], at: [0, 6, 0], look: [0, 0, 0], color: 0xffe4be, gain: 3.4 },
      { size: [4, 5], at: [-6, 2.5, 2], look: [0, 1, 0], color: 0xffcf94, gain: 1.5 },
      { size: [4, 5], at: [6, 2, -2], look: [0, 1, 0], color: 0xd8e2f0, gain: 0.9 },
    ],
  },
  "golden-hour": {
    bg: 0x7c8eb0,
    ground: 0x4d3728,
    panels: [
      { size: [6, 5], at: [-7, 2.8, -5], look: [0, 0.5, 0], color: 0xffbe75, gain: 4.8 },
      { size: [10, 6], at: [5, 5, 4], look: [0, 1, 0], color: 0x9ec4f0, gain: 1.3 },
      { size: [8, 4], at: [0, 2, 7], look: [0, 1, 0], color: 0xffd5a3, gain: 1.2 },
    ],
  },
  overcast: {
    bg: 0xb6c4d1,
    ground: 0x4b4f54,
    panels: [
      { size: [12, 12], at: [0, 8, 0], look: [0, 0, 0], color: 0xeaf1f7, gain: 2.2 },
      { size: [8, 5], at: [-7, 3, 2], look: [0, 1, 0], color: 0xd7e2ec, gain: 1.1 },
      { size: [8, 5], at: [7, 3, -2], look: [0, 1, 0], color: 0xd7e2ec, gain: 1.1 },
    ],
  },
  "neon-night": {
    bg: 0x101326,
    ground: 0x0a0912,
    panels: [
      { size: [4, 6], at: [-6, 3, 2], look: [0, 1, 0], color: 0x4de1ff, gain: 3.0 },
      { size: [4, 6], at: [6, 3, -1], look: [0, 1, 0], color: 0xff4fa8, gain: 2.6 },
      { size: [5, 4], at: [0, 6, -5], look: [0, 1, 0], color: 0x7d6bff, gain: 1.6 },
    ],
  },
  "indoor-cool": {
    bg: 0xbcccd4,
    ground: 0x3b444a,
    panels: [
      { size: [8, 8], at: [0, 7, 0], look: [0, 0, 0], color: 0xf0fbff, gain: 3.1 },
      { size: [5, 4], at: [-6, 2.5, 2], look: [0, 1, 0], color: 0xdaf0f8, gain: 1.4 },
      { size: [5, 4], at: [6, 2.5, -2], look: [0, 1, 0], color: 0xe6f4fa, gain: 1.2 },
    ],
  },
  underwater: {
    bg: 0x155d73,
    ground: 0x0a2936,
    panels: [
      { size: [9, 9], at: [0, 7, 0], look: [0, 0, 0], color: 0x8ef2ff, gain: 3.2 },
      { size: [7, 4], at: [-6, 2, 2], look: [0, 0.5, 0], color: 0x2ba4bf, gain: 1.1 },
      { size: [7, 4], at: [6, 2, -2], look: [0, 0.5, 0], color: 0x1f8aa6, gain: 1.0 },
    ],
  },
  space: {
    bg: 0x03050a,
    ground: 0x020306,
    panels: [
      { size: [3, 3], at: [-7, 4, -5], look: [0, 0, 0], color: 0xffffff, gain: 6.0 },
      { size: [8, 5], at: [6, -2, 5], look: [0, 0, 0], color: 0x4f8ee0, gain: 0.9 },
      { size: [6, 4], at: [0, 6, 6], look: [0, 0, 0], color: 0x1a2844, gain: 0.35 },
    ],
  },
  arctic: {
    bg: 0xc2daf0,
    ground: 0xa4b8cc,
    panels: [
      { size: [7, 7], at: [-5, 6, -4], look: [0, 0, 0], color: 0xf4f9ff, gain: 3.6 },
      { size: [10, 5], at: [6, 3, 4], look: [0, 1, 0], color: 0xbce0ff, gain: 1.6 },
      { size: [10, 4], at: [0, -1, 6], look: [0, 1, 0], color: 0xdcebf7, gain: 1.3 },
    ],
  },
  "dark-stage": {
    bg: 0x12161f,
    ground: 0x090b10,
    panels: [
      { size: [5, 5], at: [0, 7, 1], look: [0, 0, 0], color: 0xfff0d8, gain: 3.0 },
      { size: [3, 5], at: [5, 3, -5], look: [0, 1, 0], color: 0xc4dbff, gain: 1.8 },
      { size: [4, 4], at: [-6, 2, 2], look: [0, 1, 0], color: 0x2c3b54, gain: 0.65 },
    ],
  },
  "explainer-teal": {
    bg: 0x8fb0ba,
    ground: 0x30383e,
    panels: [
      { size: [8, 8], at: [0, 6, 0], look: [0, 0, 0], color: 0xffffff, gain: 3.8 },
      { size: [3, 6], at: [-6, 2, 2], look: [0, 1, 0], color: 0xf4fafc, gain: 1.6 },
      { size: [3, 6], at: [6, 2, -2], look: [0, 1, 0], color: 0xfff7ec, gain: 1.3 },
      { size: [6, 2], at: [-5, -0.5, -1], look: [0, -0.5, 0], color: 0x2aa3b8, gain: 1.1 },
      { size: [6, 2], at: [5, -0.5, 1], look: [0, -0.5, 0], color: 0x2aa3b8, gain: 1.1 },
    ],
  },
};

export interface EnvironmentOptions {
  preset?: EnvironmentPreset;
  spec?: EnvironmentSpec;
  bg?: THREE.ColorRepresentation;
  ground?: THREE.ColorRepresentation | null;
  panels?: readonly EnvironmentPanelSpec[];
  sigma?: number;
}

export interface EnvironmentHandle {
  texture: THREE.Texture;
  dispose: () => void;
}

const VALID_ENV_PRESETS = [...Object.keys(ENVIRONMENT_PRESETS), "room"].join(" | ");

function disposeSceneMeshes(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
}

function wrapTargetHandle(target: THREE.WebGLRenderTarget): EnvironmentHandle {
  let active: THREE.WebGLRenderTarget | null = target;
  return {
    texture: target.texture,
    dispose() {
      if (!active) return;
      active.dispose();
      active = null;
    },
  };
}

export function buildEnvironmentScene(
  presetOrSpec: EnvironmentPreset | EnvironmentSpec = "studio",
): THREE.Scene {
  if (presetOrSpec === "room") return new RoomEnvironment();

  const spec =
    typeof presetOrSpec === "string"
      ? Object.hasOwn(ENVIRONMENT_PRESETS, presetOrSpec)
        ? ENVIRONMENT_PRESETS[presetOrSpec]
        : undefined
      : presetOrSpec;

  if (!spec) {
    throw new Error(
      `Unknown environment preset ${JSON.stringify(presetOrSpec)}; expected ${VALID_ENV_PRESETS}`,
    );
  }

  const env = new THREE.Scene();
  env.background = new THREE.Color(spec.bg);
  for (const panel of spec.panels) {
    const color = new THREE.Color(panel.color).multiplyScalar(nonNegFinite(panel.gain, 1));
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(panel.size[0], panel.size[1]),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false }),
    );
    mesh.position.set(...panel.at);
    mesh.lookAt(...panel.look);
    env.add(mesh);
  }
  if (spec.ground !== null) {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshBasicMaterial({ color: spec.ground ?? 0x2e343a, toneMapped: false }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -3;
    env.add(floor);
  }
  return env;
}

export function createEnvironment(
  renderer: THREE.WebGLRenderer,
  opts: EnvironmentOptions = {},
): EnvironmentHandle {
  const hasOverrides =
    opts.bg !== undefined || opts.ground !== undefined || opts.panels !== undefined;
  let targetSpec: EnvironmentPreset | EnvironmentSpec;
  if (opts.spec) {
    targetSpec = opts.spec;
  } else if (hasOverrides) {
    if (opts.preset !== undefined) {
      if (opts.preset === "room") {
        throw new Error('Environment preset "room" does not accept bg/ground/panels overrides');
      }
      if (!Object.hasOwn(ENVIRONMENT_PRESETS, opts.preset)) {
        throw new Error(
          `Unknown environment preset ${JSON.stringify(opts.preset)}; expected ${VALID_ENV_PRESETS}`,
        );
      }
      const base = ENVIRONMENT_PRESETS[opts.preset];
      targetSpec = {
        bg: opts.bg ?? base.bg,
        ground: opts.ground !== undefined ? opts.ground : base.ground,
        panels: opts.panels ?? base.panels,
      };
    } else {
      targetSpec = {
        bg: opts.bg ?? ENVIRONMENT_PRESETS.studio.bg,
        ground: opts.ground !== undefined ? opts.ground : ENVIRONMENT_PRESETS.studio.ground,
        panels: opts.panels ?? ENVIRONMENT_PRESETS.studio.panels,
      };
    }
  } else {
    targetSpec = opts.preset ?? "studio";
  }

  const envScene = buildEnvironmentScene(targetSpec);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget | null = null;
  try {
    target = pmrem.fromScene(envScene, nonNegFinite(opts.sigma, 0.04));
  } finally {
    pmrem.dispose();
    if (envScene instanceof RoomEnvironment) envScene.dispose();
    else disposeSceneMeshes(envScene);
  }
  return wrapTargetHandle(target);
}

export interface SkyEnvironmentOptions {
  sigma?: number;
  near?: number;
  far?: number;
  size?: number;
}

export function createSkyEnvironment(
  renderer: THREE.WebGLRenderer,
  skySpec: SkyDomeOptions = {},
  opts: SkyEnvironmentOptions = {},
): EnvironmentHandle {
  const envScene = new THREE.Scene();
  const dome = createSkyDome({ ...skySpec, radius: 50 });
  envScene.add(dome.mesh);
  const sigma = nonNegFinite(opts.sigma, 0.02);
  const near = Math.max(0.001, finiteOr(opts.near, 0.1));
  const far = Math.max(near + 1, finiteOr(opts.far, 100));
  const size = Math.max(16, Math.round(finiteOr(opts.size, 256)));
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget | null = null;
  try {
    target = pmrem.fromScene(envScene, sigma, near, far, { size });
  } finally {
    pmrem.dispose();
    dome.dispose();
  }
  return wrapTargetHandle(target);
}

export interface PhysicalSkyEnvironmentOptions
  extends PhysicalSkyDomeOptions,
    SkyEnvironmentOptions {}

export interface PhysicalSkyCloudOptions extends VolumetricCloudDomeOptions {
  time?: number;
}

export function createPhysicalSkyEnvironment(
  renderer: THREE.WebGLRenderer,
  skyOpts: PhysicalSkyEnvironmentOptions = {},
  cloudOpts?: PhysicalSkyCloudOptions | false,
): EnvironmentHandle {
  const envScene = new THREE.Scene();
  let sky: ReturnType<typeof createPhysicalSkyDome> | null = null;
  let clouds: ReturnType<typeof createVolumetricCloudDome> | null = null;
  let pmrem: THREE.PMREMGenerator | null = null;
  let target: THREE.WebGLRenderTarget | null = null;
  try {
    sky = createPhysicalSkyDome({ ...skyOpts, radius: 50 });
    envScene.add(sky.mesh);
    if (cloudOpts && typeof cloudOpts === "object") {
      clouds = createVolumetricCloudDome({ ...cloudOpts, radius: 48 });
      if (cloudOpts.sunDir === undefined) {
        clouds.syncWithSun(sky.uniforms.uSunDir.value);
      }
      if (cloudOpts.time !== undefined) {
        clouds.update(cloudOpts.time);
      }
      envScene.add(clouds.mesh);
    }
    const sigma = nonNegFinite(skyOpts.sigma, 0.02);
    const near = Math.max(0.001, finiteOr(skyOpts.near, 0.1));
    const far = Math.max(near + 1, finiteOr(skyOpts.far, 100));
    const size = Math.max(16, Math.round(finiteOr(skyOpts.size, 256)));
    pmrem = new THREE.PMREMGenerator(renderer);
    target = pmrem.fromScene(envScene, sigma, near, far, { size });
  } finally {
    pmrem?.dispose();
    clouds?.dispose();
    sky?.dispose();
  }
  return wrapTargetHandle(target);
}

export interface SceneProbeOptions {
  position?: Vec3Like;
  sigma?: number;
  near?: number;
  far?: number;
  size?: number;
}

export interface SubFrameSample {
  index: number;
  count: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const _sunAim = new THREE.Vector3();
const _sunSide = new THREE.Vector3();
const _sunUp = new THREE.Vector3();

export function softenSunShadow(
  rig: LightingRig,
  sample: SubFrameSample | undefined,
  sunDiameterDeg: number,
): void {
  if (!sample || sample.count <= 1 || !(sunDiameterDeg > 0)) return;
  const target = rig.key.target.position;
  const distance = rig.key.position.distanceTo(target);
  if (!(distance > 0)) return;
  _sunAim.subVectors(rig.key.position, target).normalize();
  _sunSide.set(0, 1, 0).cross(_sunAim);
  if (_sunSide.lengthSq() < 1e-8) _sunSide.set(1, 0, 0);
  _sunSide.normalize();
  _sunUp.crossVectors(_sunAim, _sunSide);
  const pairs = Math.floor(sample.count / 2);
  const slot = sample.index - (sample.count % 2);
  if (slot < 0) return;
  const pair = Math.floor(slot / 2);
  const side = slot % 2 === 0 ? 1 : -1;
  const radius = Math.tan(degToRad(sunDiameterDeg / 2)) * Math.sqrt((pair + 0.5) / pairs) * side;
  const angle = pair * GOLDEN_ANGLE;
  _sunAim
    .addScaledVector(_sunSide, Math.cos(angle) * radius)
    .addScaledVector(_sunUp, Math.sin(angle) * radius)
    .normalize();
  rig.key.position.copy(target).addScaledVector(_sunAim, distance);
}

export function bakeSceneProbe(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  opts: SceneProbeOptions = {},
): EnvironmentHandle {
  const position = new THREE.Vector3();
  if (opts.position) writeVec3(position, opts.position);
  const sigma = nonNegFinite(opts.sigma, 0.02);
  const near = Math.max(0.001, finiteOr(opts.near, 0.05));
  const far = Math.max(near + 1, finiteOr(opts.far, 120));
  const size = Math.max(16, Math.round(finiteOr(opts.size, 256)));
  scene.updateMatrixWorld();
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget | null = null;
  try {
    target = withSharedShadows(renderer, () =>
      linkedTogether(renderer, scene, () => pmrem.fromScene(scene, sigma, near, far, { size, position })),
    );
  } finally {
    pmrem.dispose();
  }
  return wrapTargetHandle(target);
}

export interface BoxProbeOptions {
  boxMin?: Vec3Like;
  boxMax?: Vec3Like;
  center?: Vec3Like;
  size?: Vec3Like;
  probePos?: Vec3Like;
  position?: Vec3Like;
  sigma?: number;
  near?: number;
  far?: number;
  resolution?: number;
  hide?: readonly THREE.Object3D[];
}

export interface BoxProbeHandle extends EnvironmentHandle {
  boxMin: THREE.Vector3;
  boxMax: THREE.Vector3;
  probePos: THREE.Vector3;
}

export function bakeBoxProbe(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  opts: BoxProbeOptions = {},
): BoxProbeHandle {
  const boxMin = new THREE.Vector3();
  const boxMax = new THREE.Vector3();
  if (opts.boxMin && opts.boxMax) {
    writeVec3(boxMin, opts.boxMin);
    writeVec3(boxMax, opts.boxMax);
    const minX = Math.min(boxMin.x, boxMax.x);
    const minY = Math.min(boxMin.y, boxMax.y);
    const minZ = Math.min(boxMin.z, boxMax.z);
    const maxX = Math.max(boxMin.x, boxMax.x);
    const maxY = Math.max(boxMin.y, boxMax.y);
    const maxZ = Math.max(boxMin.z, boxMax.z);
    boxMin.set(minX, minY, minZ);
    boxMax.set(maxX, maxY, maxZ);
  } else {
    const center = opts.center ? writeVec3(new THREE.Vector3(), opts.center) : new THREE.Vector3(0, 2, 0);
    const sizeVec = opts.size ? writeVec3(new THREE.Vector3(), opts.size) : new THREE.Vector3(10, 4, 10);
    const hx = Math.max(0.05, Math.abs(sizeVec.x) * 0.5);
    const hy = Math.max(0.05, Math.abs(sizeVec.y) * 0.5);
    const hz = Math.max(0.05, Math.abs(sizeVec.z) * 0.5);
    boxMin.set(center.x - hx, center.y - hy, center.z - hz);
    boxMax.set(center.x + hx, center.y + hy, center.z + hz);
  }

  const probePos = new THREE.Vector3();
  if (opts.probePos) {
    writeVec3(probePos, opts.probePos);
  } else if (opts.position) {
    writeVec3(probePos, opts.position);
  } else {
    probePos.addVectors(boxMin, boxMax).multiplyScalar(0.5);
  }

  const sigma = nonNegFinite(opts.sigma, 0.02);
  const near = Math.max(0.001, finiteOr(opts.near, 0.05));
  const far = Math.max(near + 1, finiteOr(opts.far, 120));
  const resolution = Math.max(16, Math.round(finiteOr(opts.resolution, 256)));
  const hidden = (opts.hide ?? []).filter((o) => o.visible);

  scene.updateMatrixWorld();
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget | null = null;
  try {
    for (const o of hidden) o.visible = false;
    target = withSharedShadows(renderer, () =>
      linkedTogether(renderer, scene, () =>
        pmrem.fromScene(scene, sigma, near, far, { size: resolution, position: probePos }),
      ),
    );
  } finally {
    for (const o of hidden) o.visible = true;
    pmrem.dispose();
  }
  const base = wrapTargetHandle(target);
  return {
    texture: base.texture,
    boxMin,
    boxMax,
    probePos,
    dispose: base.dispose,
  };
}

export type CinemaEnvironmentFormat = "auto" | "hdr" | "exr" | "ultrahdr" | "ktx2";

export interface CinemaEnvironmentOptions {
  format?: CinemaEnvironmentFormat;
  transcoderPath?: string;
  dataType?: typeof THREE.HalfFloatType | typeof THREE.FloatType;
}

export function detectEnvironmentFormat(
  url: string,
  format: CinemaEnvironmentFormat = "auto",
): Exclude<CinemaEnvironmentFormat, "auto"> {
  if (format !== "auto") return format;
  const clean = url.split(/[?#]/)[0]?.toLowerCase() ?? "";
  if (clean.endsWith(".exr")) return "exr";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "ultrahdr";
  if (clean.endsWith(".ktx2")) return "ktx2";
  return "hdr";
}

export async function loadCinemaEnvironment(
  renderer: THREE.WebGLRenderer,
  url: string,
  opts: CinemaEnvironmentOptions = {},
): Promise<EnvironmentHandle> {
  const kind = detectEnvironmentFormat(url, opts.format ?? "auto");
  const dataType = opts.dataType ?? THREE.HalfFloatType;
  let rawTex: THREE.Texture | null = null;
  let ktx2Loader: KTX2Loader | null = null;

  try {
    if (kind === "exr") {
      const loader = new EXRLoader();
      loader.setDataType(dataType);
      rawTex = await loader.loadAsync(url);
    } else if (kind === "ultrahdr") {
      const loader = new UltraHDRLoader();
      loader.setDataType(dataType);
      rawTex = await loader.loadAsync(url);
    } else if (kind === "ktx2") {
      ktx2Loader = new KTX2Loader();
      if (opts.transcoderPath) {
        ktx2Loader.setTranscoderPath(opts.transcoderPath);
      }
      if (renderer && typeof (renderer as { capabilities?: unknown }).capabilities === "object") {
        ktx2Loader.detectSupport(renderer);
      }
      rawTex = await ktx2Loader.loadAsync(url);
    } else {
      const loader = new HDRLoader();
      rawTex = await loader.loadAsync(url);
    }

    const pmrem = new THREE.PMREMGenerator(renderer);
    let target: THREE.WebGLRenderTarget | null = null;
    try {
      const isCube =
        (rawTex as THREE.CubeTexture).isCubeTexture === true ||
        rawTex.mapping === THREE.CubeReflectionMapping ||
        rawTex.mapping === THREE.CubeRefractionMapping;
      target = isCube
        ? pmrem.fromCubemap(rawTex as THREE.CubeTexture)
        : pmrem.fromEquirectangular(rawTex);
    } finally {
      pmrem.dispose();
    }
    return wrapTargetHandle(target);
  } finally {
    rawTex?.dispose();
    ktx2Loader?.dispose();
  }
}

export async function loadHDREnvironment(
  renderer: THREE.WebGLRenderer,
  url: string,
  opts: CinemaEnvironmentOptions = {},
): Promise<EnvironmentHandle> {
  return loadCinemaEnvironment(renderer, url, opts);
}

let rectAreaLightReady = false;

export interface AreaLightOptions {
  color?: THREE.ColorRepresentation;
  intensity?: number;
  width?: number;
  height?: number;
  at?: Vec3Like;
  lookAt?: Vec3Like;
}

export function createAreaLight(opts: AreaLightOptions = {}): THREE.RectAreaLight {
  ensureRectAreaLightUniforms();
  const light = new THREE.RectAreaLight(
    opts.color ?? 0xffffff,
    opts.intensity ?? 2,
    opts.width ?? 2,
    opts.height ?? 2,
  );
  if (opts.at) writeVec3(light.position, opts.at);
  if (opts.lookAt) {
    writeVec3(_dir, opts.lookAt);
    light.lookAt(_dir);
  }
  return light;
}

export interface LookdevBallsOptions {
  radius?: number;
  at?: Vec3Like;
  spacing?: number;
}

export interface LookdevBallsHandle {
  group: THREE.Group;
  grey: THREE.Mesh;
  chrome: THREE.Mesh;
  dispose: () => void;
}

export function createLookdevBalls(opts: LookdevBallsOptions = {}): LookdevBallsHandle {
  const radius = Math.max(0.05, finiteOr(opts.radius, 0.25));
  const spacing = Math.max(radius * 2.4, finiteOr(opts.spacing, radius * 2.8));
  const group = new THREE.Group();
  group.name = "LookdevBalls";
  if (opts.at) writeVec3(group.position, opts.at);
  else group.position.set(0, 1.2, 0);

  const geo = new THREE.SphereGeometry(radius, 32, 24);
  const greyMat = new THREE.MeshStandardMaterial({
    name: "LookdevGrey18",
    color: 0x767676,
    roughness: 0.85,
    metalness: 0,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    name: "LookdevChrome",
    color: 0xe0e0e0,
    roughness: 0.02,
    metalness: 1,
  });

  const grey = new THREE.Mesh(geo, greyMat);
  grey.name = "LookdevGrey18";
  grey.position.x = -spacing * 0.5;
  grey.castShadow = grey.receiveShadow = true;

  const chrome = new THREE.Mesh(geo, chromeMat);
  chrome.name = "LookdevChrome";
  chrome.position.x = spacing * 0.5;
  chrome.castShadow = chrome.receiveShadow = true;

  group.add(grey, chrome);
  return {
    group,
    grey,
    chrome,
    dispose() {
      group.removeFromParent();
      geo.dispose();
      greyMat.dispose();
      chromeMat.dispose();
    },
  };
}

const DUAL_CASCADE_SHADED_MARKER = "vDirectionalShadowCoord[ i ] ) : 1.0;";
const DUAL_CASCADE_START = "\n/*dual-cascade-start*/";
const DUAL_CASCADE_END = "/*dual-cascade-end*/";
const DUAL_CASCADE_SNIPPET = `${DUAL_CASCADE_SHADED_MARKER}${DUAL_CASCADE_START}
		#if NUM_DIR_LIGHT_SHADOWS >= 2
		{
			vec3 nearSunCascade = abs( vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w * 2.0 - 1.0 );
			float rim = smoothstep( 0.86, 0.98, max( nearSunCascade.x, max( nearSunCascade.y, nearSunCascade.z ) ) );
			#if UNROLLED_LOOP_INDEX == 0
			directLight.color *= 1.0 - rim;
			#elif UNROLLED_LOOP_INDEX == 1
			directLight.color *= rim;
			#endif
		}
		#endif
${DUAL_CASCADE_END}`;
let shareSkyLightRefCount = 0;

function installShareSkyLightShaderPatch(): void {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (chunk.includes(DUAL_CASCADE_START)) return;
  if (!chunk.includes(DUAL_CASCADE_SHADED_MARKER)) {
    throw new Error("shareSkyLight: unexpected Three.js lights_fragment_begin shader chunk");
  }
  THREE.ShaderChunk.lights_fragment_begin = chunk.replace(
    DUAL_CASCADE_SHADED_MARKER,
    DUAL_CASCADE_SNIPPET,
  );
}

export function shareSkyLight(): void {
  installShareSkyLightShaderPatch();
  shareSkyLightRefCount++;
}

export function reapplyShareSkyLightShaderPatchIfActive(): void {
  if (shareSkyLightRefCount > 0) {
    installShareSkyLightShaderPatch();
  }
}

export function unshareSkyLight(): void {
  if (shareSkyLightRefCount > 0) shareSkyLightRefCount--;
  if (shareSkyLightRefCount > 0) return;
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const start = chunk.indexOf(DUAL_CASCADE_START);
  const end = chunk.indexOf(DUAL_CASCADE_END);
  if (start !== -1 && end !== -1 && end >= start) {
    THREE.ShaderChunk.lights_fragment_begin =
      chunk.slice(0, start) + chunk.slice(end + DUAL_CASCADE_END.length);
  }
}

export interface DualCascadeSunOptions {
  mapSize?: number;
  shadowRadius?: number;
  installShaderPatch?: boolean;
  name?: string;
}

export interface DualCascadeSunHandle {
  light: THREE.DirectionalLight;
  follow: (
    key: THREE.DirectionalLight,
    center: Vec3Like,
    reach: number,
  ) => void;
  dispose: () => void;
}

export function createDualCascadeSun(
  opts: DualCascadeSunOptions = {},
): DualCascadeSunHandle {
  const installPatch = opts.installShaderPatch ?? true;
  if (installPatch) shareSkyLight();
  const mapSize = Math.max(64, Math.round(finiteOr(opts.mapSize, 4096)));
  const light = new THREE.DirectionalLight();
  light.name = opts.name ?? "Far sun";
  light.castShadow = true;
  light.shadow.mapSize.set(mapSize, mapSize);
  light.shadow.radius = nonNegFinite(opts.shadowRadius, 1.2);
  const centerVec = new THREE.Vector3();
  const wayVec = new THREE.Vector3();
  let disposed = false;

  return {
    light,
    follow(key, center, reach) {
      if (disposed) return;
      const safeReach = Math.max(1, finiteOr(reach, 40));
      writeVec3(centerVec, center);
      wayVec.subVectors(key.position, key.target.position);
      if (wayVec.lengthSq() > 1e-12) wayVec.normalize();
      else wayVec.set(0, 1, 0);
      light.target.position.copy(centerVec);
      light.target.updateMatrixWorld();
      light.position.copy(centerVec).addScaledVector(wayVec, safeReach * 2);
      light.color.copy(key.color);
      light.intensity = key.intensity;
      const cam = light.shadow.camera;
      cam.left = cam.bottom = -safeReach;
      cam.right = cam.top = safeReach;
      cam.near = 1;
      cam.far = safeReach * 4;
      cam.updateProjectionMatrix();
      light.shadow.bias = -0.0002;
      light.shadow.normalBias = (2.4 * safeReach) / mapSize;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (installPatch) unshareSkyLight();
      light.removeFromParent();
      light.target.removeFromParent();
      disposeShadowTargets(light.shadow);
      light.dispose();
    },
  };
}
