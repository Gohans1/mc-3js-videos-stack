import * as THREE from "three";
import { CSM, type CSMMode } from "three/addons/csm/CSM.js";

import {
  type LightingRig,
  reapplyShareSkyLightShaderPatchIfActive,
  resizeShadowWindow,
  shareSkyLight,
  unshareSkyLight,
} from "./lights";
import type { Vec3 } from "./lights-meta";
import { addMaterialHook, type MaterialHookHandle } from "./material-hooks";

export type ShadowVec3Like = Vec3 | THREE.Vector3;

export interface CascadedSunOptions {
  cascades?: number;
  maxFar?: number;
  mode?: CSMMode;
  customSplitsCallback?: (
    cascades: number,
    cameraNear: number,
    cameraFar: number,
    breaks: number[],
  ) => void;
  shadowMapSize?: number;
  shadowBias?: number;
  normalBias?: number;
  shadowRadius?: number;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  direction?: ShadowVec3Like;
  sunDir?: ShadowVec3Like;
  lightNear?: number;
  lightFar?: number;
  lightMargin?: number;
  fade?: boolean;
}

export interface CascadedSunHandle {
  csm: CSM;
  lights: THREE.DirectionalLight[];
  cascades: number;
  setupMaterial: (material: THREE.Material) => void;
  setupScene: (root?: THREE.Object3D) => number;
  setDirection: (dir: ShadowVec3Like) => void;
  setSunDirection: (sunDir: ShadowVec3Like) => void;
  setColor: (color: THREE.ColorRepresentation) => void;
  setIntensity: (intensity: number) => void;
  updateFrustums: () => void;
  update: () => void;
  dispose: () => void;
}

export interface StablePCFOptions {
  samples?: number;
  radiusScale?: number;
}

export interface StablePCFHandle {
  readonly samples: number;
  readonly radiusScale: number;
  isInstalled: () => boolean;
  uninstall: () => void;
}

export interface PCSSOptions {
  renderer?: THREE.WebGLRenderer;
  autoSwitchShadowMapType?: boolean;
  lightSize?: number;
  /** Radius of the blocker search as a share of the light's size: small for a sun, whose shadows never need a wide search. */
  searchScale?: number;
  blockerSamples?: number;
  pcfSamples?: number;
  minPenumbra?: number;
  maxPenumbra?: number;
}

export interface PCSSHandle {
  readonly lightSize: number;
  readonly blockerSamples: number;
  readonly pcfSamples: number;
  isEnabled: () => boolean;
  disable: () => void;
}

export interface PCSSValidation {
  valid: boolean;
  reason?: string;
}

export type ShadowCastingLight = THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight;

export interface ShadowLightConfig {
  castShadow?: boolean;
  mapSize?: number | readonly [number, number];
  bias?: number;
  normalBias?: number;
  radius?: number;
  intensity?: number;
  autoUpdate?: boolean;
  staticShadow?: boolean;
  near?: number;
  far?: number;
  extent?: number;
  bounds?: THREE.Box3 | THREE.Object3D;
  padding?: number;
  snap?: boolean;
}

export interface ShadowLightHandle<T extends ShadowCastingLight = ShadowCastingLight> {
  light: T;
  refresh: () => void;
  snap: (target?: ShadowVec3Like) => void;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

const _tmpVec = new THREE.Vector3();
const _tmpTarget = new THREE.Vector3();
const _tmpForward = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();
const _tmpInvMat = new THREE.Matrix4();
const _tmpLightPos = new THREE.Vector3();
const _tmpSnapped = new THREE.Vector3();
const _tmpDelta = new THREE.Vector3();
const _tmpBox = new THREE.Box3();
const _tmpLightBox = new THREE.Box3();
const _tmpCorner = new THREE.Vector3();

function readVec3(out: THREE.Vector3, v: ShadowVec3Like): THREE.Vector3 {
  if (v instanceof THREE.Vector3) {
    return out.set(finiteOr(v.x, 0), finiteOr(v.y, 0), finiteOr(v.z, 0));
  }
  return out.set(finiteOr(v[0], 0), finiteOr(v[1], 0), finiteOr(v[2], 0));
}

const REACH_PER_LOOK = 3;
const MIN_REACH = 30;
const MAX_REACH = 200;
const SIZE_STEPS_PER_DOUBLING = 4;
const CASTER_ROOM = 150;

const _eye = new THREE.Vector3();
const _lens = new THREE.PerspectiveCamera();
const _sun = new THREE.Vector3();
const _centre = new THREE.Vector3();
const _corners = Array.from({ length: 8 }, () => new THREE.Vector3());

function viewSliceSphere(camera: THREE.PerspectiveCamera, reach: number): number {
  const inverse = camera.projectionMatrixInverse;
  for (let i = 0; i < 4; i++) {
    const x = i & 1 ? 1 : -1;
    const y = i & 2 ? 1 : -1;
    const near = _corners[i]!.set(x, y, -1).applyMatrix4(inverse);
    const far = _corners[i + 4]!.set(x, y, 1).applyMatrix4(inverse);
    far.lerpVectors(near, far, (reach - camera.near) / (camera.far - camera.near));
  }
  const spread = (c: THREE.Vector3) => c.x * c.x + c.y * c.y;
  const depth = THREE.MathUtils.clamp(
    (spread(_corners[4]!) + reach ** 2 - spread(_corners[0]!) - camera.near ** 2) /
      (2 * (reach - camera.near)),
    camera.near,
    reach,
  );
  _centre.set(0, 0, -depth);
  return Math.max(..._corners.map((c) => c.distanceTo(_centre)));
}

export interface LensPose {
  p: ShadowVec3Like;
  l: ShadowVec3Like;
  fov: number;
  shift?: readonly [number, number];
}

const reachFor = (look: number, far: number) =>
  Math.min(far, THREE.MathUtils.clamp(look * REACH_PER_LOOK, MIN_REACH, MAX_REACH));

export const LENS_CAP = 64;
const LENS_SPREAD = 25;

export function shotLensTimes(from: number, to: number, keys: readonly number[]): number[] {
  const spread = (count: number) =>
    Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));
  const within = keys.filter((t) => t > from && t < to);
  const evenly = Math.min(LENS_SPREAD, LENS_CAP - within.length);
  return evenly < 2 ? spread(LENS_CAP) : [...spread(evenly), ...within];
}

export function holdShotLenses() {
  const held = new Map<number, { inputs: readonly unknown[]; poses: readonly LensPose[] }>();
  return (
    shot: number,
    inputs: readonly unknown[],
    sample: () => readonly LensPose[],
    dragging = false,
  ): readonly LensPose[] => {
    const last = held.get(shot);
    if (last && (dragging || inputs.every((input, i) => input === last.inputs[i])))
      return last.poses;
    const poses = sample();
    held.set(shot, { inputs, poses });
    return poses;
  };
}

function widestSlice(camera: THREE.PerspectiveCamera, shot: readonly LensPose[]): number {
  let radius = 0;
  _lens.aspect = camera.aspect;
  _lens.near = camera.near;
  _lens.far = camera.far;
  for (const pose of shot) {
    _lens.fov = pose.fov;
    _lens.updateProjectionMatrix();
    const [x, y] = pose.shift ?? [0, 0];
    _lens.projectionMatrix.elements[8] = x;
    _lens.projectionMatrix.elements[9] = y;
    _lens.projectionMatrixInverse.copy(_lens.projectionMatrix).invert();
    const look = readVec3(_eye, pose.p).distanceTo(readVec3(_centre, pose.l));
    const reach = reachFor(look, camera.far);
    if (reach > camera.near) radius = Math.max(radius, viewSliceSphere(_lens, reach));
  }
  return radius;
}

export function followSunShadow(
  rig: LightingRig,
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  lookAt: ShadowVec3Like,
  shot: readonly LensPose[] = [],
): void {
  const key = rig.key;
  _sun.subVectors(key.position, key.target.position);
  if (!(key.shadow.intensity > 0) || _sun.lengthSq() < 1e-12) return;
  camera.updateMatrixWorld();
  const perspective = camera as THREE.PerspectiveCamera;
  const widest = perspective.isPerspectiveCamera ? widestSlice(perspective, shot) : 0;
  const look = camera.getWorldPosition(_eye).distanceTo(readVec3(_centre, lookAt));
  const reach = reachFor(look, camera.far);
  if (!(reach > camera.near)) return;
  const live = viewSliceSphere(perspective, reach);
  const radius = widest || live;
  const extent =
    2 ** (Math.ceil(Math.log2(radius) * SIZE_STEPS_PER_DOUBLING) / SIZE_STEPS_PER_DOUBLING);
  if (!resizeShadowWindow(rig, extent, 2 * extent + CASTER_ROOM)) return;
  key.target.position.copy(_centre.applyMatrix4(camera.matrixWorld));
  key.position.copy(_centre).addScaledVector(_sun.normalize(), extent + CASTER_ROOM);
  snapShadowCamera(key);
}

const ORIGINAL_LIGHTS_FRAGMENT_BEGIN = THREE.ShaderChunk.lights_fragment_begin;
const ORIGINAL_LIGHTS_PARS_BEGIN = THREE.ShaderChunk.lights_pars_begin;
let activeCsmCount = 0;
let csmHookSeq = 0;

const ORIGINAL_SHADOWMAP_PARS_FRAGMENT = THREE.ShaderChunk.shadowmap_pars_fragment;

interface StablePCFConfig {
  samples: number;
  radiusScale: number;
}

interface PCSSConfig {
  lightSize: number;
  searchScale: number;
  blockerSamples: number;
  pcfSamples: number;
  minPenumbra: number;
  maxPenumbra: number;
}

let activeStablePcf: StablePCFConfig | null = null;
let activePcss: PCSSConfig | null = null;

const GLSL_SHADOW_PCG_HELPERS = `
float fsShadowIgn( vec2 p ) {
  return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}
vec2 fsShadowVogelDisk( int sampleIndex, int samplesCount, float phi ) {
  const float goldenAngle = 2.399963229728653;
  float r = sqrt( ( float( sampleIndex ) + 0.5 ) / float( samplesCount ) );
  float theta = float( sampleIndex ) * goldenAngle + phi;
  return vec2( cos( theta ), sin( theta ) ) * r;
}
`;

function buildStablePcfFunction(cfg: StablePCFConfig): string {
  const n = cfg.samples;
  const rScale = cfg.radiusScale.toFixed(4);
  return `
${GLSL_SHADOW_PCG_HELPERS}
float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  float shadow = 1.0;
  shadowCoord.xyz /= shadowCoord.w;
  #ifdef USE_REVERSED_DEPTH_BUFFER
    shadowCoord.z -= shadowBias;
  #else
    shadowCoord.z += shadowBias;
  #endif
  bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
  bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
  if ( frustumTest ) {
    vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
    vec2 radius = shadowRadius * ${rScale} * texelSize;
    float phi = fsShadowIgn( gl_FragCoord.xy ) * 6.283185307179586;
    float sum = 0.0;
    for ( int i = 0; i < ${n}; i ++ ) {
      vec2 offset = fsShadowVogelDisk( i, ${n}, phi ) * radius;
      sum += texture( shadowMap, vec3( shadowCoord.xy + offset, shadowCoord.z ) );
    }
    shadow = sum * ${(1 / n).toFixed(6)};
  }
  return mix( 1.0, shadow, shadowIntensity );
}
`;
}

function buildPcssFunction(cfg: PCSSConfig): string {
  const bSamples = cfg.blockerSamples;
  const pSamples = cfg.pcfSamples;
  const lightSize = cfg.lightSize.toFixed(6);
  const minPenumbra = cfg.minPenumbra.toFixed(6);
  const maxPenumbra = cfg.maxPenumbra.toFixed(6);
  return `
${GLSL_SHADOW_PCG_HELPERS}
float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  float shadow = 1.0;
  shadowCoord.xyz /= shadowCoord.w;
  #ifdef USE_REVERSED_DEPTH_BUFFER
    shadowCoord.z -= shadowBias;
  #else
    shadowCoord.z += shadowBias;
  #endif
  bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
  bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
  if ( frustumTest ) {
    float receiverDepth = shadowCoord.z;
    float phi = fsShadowIgn( gl_FragCoord.xy ) * 6.283185307179586;
    float radiusMul = max( shadowRadius, 0.25 );
    float lightWidth = ${lightSize} * radiusMul;
    float searchRadius = clamp( lightWidth * ${cfg.searchScale.toFixed(4)}, ${minPenumbra}, ${maxPenumbra} );
    float blockerSum = 0.0;
    int blockers = 0;
    for ( int i = 0; i < ${bSamples}; i ++ ) {
      vec2 sampleUV = shadowCoord.xy + fsShadowVogelDisk( i, ${bSamples}, phi ) * searchRadius;
      float d = texture2D( shadowMap, sampleUV ).r;
      #ifdef USE_REVERSED_DEPTH_BUFFER
        if ( d > receiverDepth && d > 0.0 ) {
          blockerSum += d;
          blockers ++;
        }
      #else
        if ( d < receiverDepth && d < 1.0 ) {
          blockerSum += d;
          blockers ++;
        }
      #endif
    }
    if ( blockers == 0 ) {
      shadow = 1.0;
    } else {
      float avgBlocker = blockerSum / float( blockers );
      #ifdef USE_REVERSED_DEPTH_BUFFER
        float penumbraRatio = max( avgBlocker - receiverDepth, 0.0 ) / max( 1.0 - avgBlocker, 0.0001 );
      #else
        float penumbraRatio = max( receiverDepth - avgBlocker, 0.0 ) / max( avgBlocker, 0.0001 );
      #endif
      float filterRadius = clamp( penumbraRatio * lightWidth, ${minPenumbra}, ${maxPenumbra} );
      float pcfSum = 0.0;
      for ( int i = 0; i < ${pSamples}; i ++ ) {
        vec2 sampleUV = shadowCoord.xy + fsShadowVogelDisk( i, ${pSamples}, phi ) * filterRadius;
        float d = texture2D( shadowMap, sampleUV ).r;
        #ifdef USE_REVERSED_DEPTH_BUFFER
          pcfSum += step( d, receiverDepth );
        #else
          pcfSum += step( receiverDepth, d );
        #endif
      }
      shadow = pcfSum * ${(1 / pSamples).toFixed(6)};
    }
  }
  return mix( 1.0, shadow, shadowIntensity );
}
`;
}

const PCF_GET_SHADOW_RE =
  /(#if defined\(\s*SHADOWMAP_TYPE_PCF\s*\)\s*)float getShadow\s*\(\s*sampler2DShadow[\s\S]*?return mix\(\s*1\.0,\s*shadow,\s*shadowIntensity\s*\);\s*\}/;

const BASIC_GET_SHADOW_RE =
  /(#else(?:\s*\/\/[^\n]*)?\s*)float getShadow\s*\(\s*sampler2D\s+shadowMap[\s\S]*?return mix\(\s*1\.0,\s*shadow,\s*shadowIntensity\s*\);\s*\}/;

function applyShadowChunkPatches(): void {
  let chunk = ORIGINAL_SHADOWMAP_PARS_FRAGMENT;
  if (activeStablePcf) {
    if (!PCF_GET_SHADOW_RE.test(chunk)) {
      throw new Error(
        "installStablePCF: unable to locate SHADOWMAP_TYPE_PCF getShadow in ShaderChunk.shadowmap_pars_fragment",
      );
    }
    chunk = chunk.replace(PCF_GET_SHADOW_RE, `$1${buildStablePcfFunction(activeStablePcf)}`);
  }
  if (activePcss) {
    if (!BASIC_GET_SHADOW_RE.test(chunk)) {
      throw new Error(
        "enablePCSS: unable to locate SHADOWMAP_TYPE_BASIC getShadow in ShaderChunk.shadowmap_pars_fragment",
      );
    }
    chunk = chunk.replace(BASIC_GET_SHADOW_RE, `$1${buildPcssFunction(activePcss)}`);
  }
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk;
}

export function snapShadowCamera(
  light: THREE.DirectionalLight,
  texelTarget?: ShadowVec3Like,
): void {
  const shadowCam = light.shadow.camera;
  const mapW = Math.max(1, light.shadow.mapSize.x);
  const mapH = Math.max(1, light.shadow.mapSize.y);
  const worldW = shadowCam.right - shadowCam.left;
  const worldH = shadowCam.top - shadowCam.bottom;
  if (!(worldW > 0) || !(worldH > 0)) return;

  const texelW = worldW / mapW;
  const texelH = worldH / mapH;

  if (texelTarget) {
    readVec3(_tmpTarget, texelTarget);
  } else {
    _tmpTarget.copy(light.target.position);
  }

  _tmpForward.subVectors(light.position, _tmpTarget);
  const dist = _tmpForward.length();
  if (!(dist > 1e-6)) return;
  _tmpForward.divideScalar(dist);

  _tmpUp.set(0, 1, 0);
  if (Math.abs(_tmpForward.dot(_tmpUp)) > 0.999) {
    _tmpUp.set(0, 0, 1);
  }

  _tmpMat.identity().lookAt(_tmpForward, _tmpVec.set(0, 0, 0), _tmpUp);
  _tmpInvMat.copy(_tmpMat).invert();

  _tmpLightPos.copy(_tmpTarget).applyMatrix4(_tmpInvMat);
  _tmpSnapped.set(
    Math.round(_tmpLightPos.x / texelW) * texelW,
    Math.round(_tmpLightPos.y / texelH) * texelH,
    _tmpLightPos.z,
  );
  _tmpSnapped.applyMatrix4(_tmpMat);

  _tmpDelta.subVectors(_tmpSnapped, _tmpTarget);
  light.target.position.copy(_tmpTarget).add(_tmpDelta);
  light.position.copy(light.target.position).addScaledVector(_tmpForward, dist);
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
}

export function installStablePCF(opts: StablePCFOptions = {}): StablePCFHandle {
  const samples = clamp(Math.round(finiteOr(opts.samples, 12)), 4, 32);
  const radiusScale = clamp(finiteOr(opts.radiusScale, 1), 0.1, 4);
  activeStablePcf = { samples, radiusScale };
  applyShadowChunkPatches();

  const handle: StablePCFHandle = {
    samples,
    radiusScale,
    isInstalled: () => activeStablePcf !== null,
    uninstall: () => {
      if (activeStablePcf === null) return;
      activeStablePcf = null;
      applyShadowChunkPatches();
    },
  };
  return handle;
}

export function uninstallStablePCF(): void {
  if (activeStablePcf === null) return;
  activeStablePcf = null;
  applyShadowChunkPatches();
}

export function isStablePCFInstalled(): boolean {
  return activeStablePcf !== null;
}

export function validatePCSSRenderer(renderer: THREE.WebGLRenderer): PCSSValidation {
  if (!renderer.shadowMap.enabled) {
    return { valid: false, reason: "renderer.shadowMap.enabled must be true for PCSS" };
  }
  if (renderer.shadowMap.type !== THREE.BasicShadowMap) {
    return {
      valid: false,
      reason:
        "Three.js r187 PCSS requires renderer.shadowMap.type = THREE.BasicShadowMap (PCFShadowMap uses hardware sampler2DShadow compare mode and does not expose raw blocker depth)",
    };
  }
  return { valid: true };
}

export function enablePCSS(opts: PCSSOptions = {}): PCSSHandle {
  const lightSize = clamp(finiteOr(opts.lightSize, 0.02), 0.001, 0.2);
  const searchScale = clamp(finiteOr(opts.searchScale, 1), 0.01, 1);
  const blockerSamples = clamp(Math.round(finiteOr(opts.blockerSamples, 12)), 4, 32);
  const pcfSamples = clamp(Math.round(finiteOr(opts.pcfSamples, 16)), 4, 32);
  const minPenumbra = clamp(finiteOr(opts.minPenumbra, 0.0008), 0.0001, 0.05);
  const maxPenumbra = clamp(finiteOr(opts.maxPenumbra, 0.06), minPenumbra, 0.25);

  if (opts.renderer && opts.autoSwitchShadowMapType !== false) {
    opts.renderer.shadowMap.enabled = true;
    opts.renderer.shadowMap.type = THREE.BasicShadowMap;
  }

  activePcss = {
    lightSize,
    searchScale,
    blockerSamples,
    pcfSamples,
    minPenumbra,
    maxPenumbra,
  };
  applyShadowChunkPatches();

  return {
    lightSize,
    blockerSamples,
    pcfSamples,
    isEnabled: () => activePcss !== null,
    disable: () => {
      if (activePcss === null) return;
      activePcss = null;
      applyShadowChunkPatches();
    },
  };
}

export function disablePCSS(): void {
  if (activePcss === null) return;
  activePcss = null;
  applyShadowChunkPatches();
}

export function isPCSSEnabled(): boolean {
  return activePcss !== null;
}

function fitDirectionalBounds(
  light: THREE.DirectionalLight,
  bounds: THREE.Box3 | THREE.Object3D,
  padding: number,
  nearOverride?: number,
  farOverride?: number,
): void {
  if (bounds instanceof THREE.Box3) {
    _tmpBox.copy(bounds);
  } else {
    bounds.updateWorldMatrix(true, true);
    _tmpBox.setFromObject(bounds);
  }
  if (_tmpBox.isEmpty()) return;

  _tmpBox.getCenter(_tmpTarget);
  _tmpForward.subVectors(light.position, light.target.position);
  let dist = _tmpForward.length();
  if (!(dist > 1e-5)) {
    _tmpForward.set(0.4, 0.8, 0.4).normalize();
    dist = Math.max(20, _tmpBox.getSize(_tmpVec).length() * 1.5);
  } else {
    _tmpForward.divideScalar(dist);
  }

  const radius = _tmpBox.getSize(_tmpVec).length() * 0.5 + padding;
  const minDist = Math.max(dist, radius + 1);
  light.target.position.copy(_tmpTarget);
  light.position.copy(_tmpTarget).addScaledVector(_tmpForward, minDist);
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();

  _tmpUp.set(0, 1, 0);
  if (Math.abs(_tmpForward.dot(_tmpUp)) > 0.999) _tmpUp.set(0, 0, 1);
  _tmpMat.identity().lookAt(light.position, light.target.position, _tmpUp).setPosition(light.position);
  _tmpInvMat.copy(_tmpMat).invert();

  _tmpLightBox.makeEmpty();
  const min = _tmpBox.min;
  const max = _tmpBox.max;
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        _tmpCorner
          .set(ix ? max.x : min.x, iy ? max.y : min.y, iz ? max.z : min.z)
          .applyMatrix4(_tmpInvMat);
        _tmpLightBox.expandByPoint(_tmpCorner);
      }
    }
  }

  const cam = light.shadow.camera;
  cam.left = _tmpLightBox.min.x - padding;
  cam.right = _tmpLightBox.max.x + padding;
  cam.bottom = _tmpLightBox.min.y - padding;
  cam.top = _tmpLightBox.max.y + padding;
  cam.near = Math.max(0.05, finiteOr(nearOverride, Math.max(0.1, -_tmpLightBox.max.z - padding)));
  cam.far = Math.max(cam.near + 1, finiteOr(farOverride, -_tmpLightBox.min.z + padding));
  cam.updateProjectionMatrix();
}

function disposeRenderTarget(target: THREE.RenderTarget): void {
  if (target.depthTexture) {
    target.depthTexture.dispose();
    target.depthTexture = null;
  }
  target.dispose();
}

function disposeShadowRenderTargets(
  shadow: THREE.LightShadow,
  keepSize?: { width: number; height: number },
): void {
  const shadowWithPass = shadow as THREE.LightShadow & {
    mapPass?: THREE.RenderTarget | null;
  };
  const map = shadow.map;
  if (map && (!keepSize || map.width !== keepSize.width || map.height !== keepSize.height)) {
    disposeRenderTarget(map);
    shadow.map = null;
  }
  const mapPass = shadowWithPass.mapPass;
  if (
    mapPass &&
    (!keepSize ||
      !shadow.map ||
      mapPass.width !== keepSize.width ||
      mapPass.height !== keepSize.height)
  ) {
    disposeRenderTarget(mapPass);
    shadowWithPass.mapPass = null;
  }
}

export function configureShadowLight<T extends ShadowCastingLight>(
  light: T,
  opts: ShadowLightConfig = {},
): ShadowLightHandle<T> {
  const isDir = (light as THREE.DirectionalLight).isDirectionalLight === true;
  const isSpot = (light as THREE.SpotLight).isSpotLight === true;

  light.castShadow = opts.castShadow ?? true;
  const defaultMap = isDir ? 2048 : 1024;
  let targetW: number;
  let targetH: number;
  if (Array.isArray(opts.mapSize)) {
    targetW = Math.max(64, Math.round(finiteOr(opts.mapSize[0], defaultMap)));
    targetH = Math.max(64, Math.round(finiteOr(opts.mapSize[1], defaultMap)));
  } else {
    const mapSize = Math.max(64, Math.round(finiteOr(opts.mapSize as number | undefined, defaultMap)));
    targetW = mapSize;
    targetH = mapSize;
  }
  disposeShadowRenderTargets(light.shadow, { width: targetW, height: targetH });
  light.shadow.mapSize.set(targetW, targetH);

  const padding = Math.max(0, finiteOr(opts.padding, 0.5));
  if (isDir) {
    const dirLight = light as THREE.DirectionalLight;
    if (opts.bounds) {
      fitDirectionalBounds(dirLight, opts.bounds, padding, opts.near, opts.far);
    } else if (opts.extent !== undefined || opts.near !== undefined || opts.far !== undefined) {
      const cam = dirLight.shadow.camera;
      if (opts.extent !== undefined) {
        const ext = Math.max(0.5, finiteOr(opts.extent, 12));
        cam.left = -ext;
        cam.right = ext;
        cam.top = ext;
        cam.bottom = -ext;
      }
      if (opts.near !== undefined) cam.near = Math.max(0.05, finiteOr(opts.near, 0.5));
      if (opts.far !== undefined) cam.far = Math.max(cam.near + 1, finiteOr(opts.far, 80));
      cam.updateProjectionMatrix();
    }

    const cam = dirLight.shadow.camera;
    const width = Math.max(0.5, cam.right - cam.left);
    const depthRange = Math.max(1, cam.far - cam.near);
    const texel = width / Math.max(64, dirLight.shadow.mapSize.x);
    const macro = width <= 4;
    dirLight.shadow.bias = finiteOr(
      opts.bias,
      macro
        ? -clamp((width < 2 ? 0.0002 : 0.0005) / depthRange, 0.000005, 0.00005)
        : -clamp(0.025 / depthRange, 0.00008, 0.0012),
    );
    dirLight.shadow.normalBias = finiteOr(
      opts.normalBias,
      clamp(1.25 * texel, macro ? 0.0002 : 0.001, 0.08),
    );
    if (opts.snap) {
      snapShadowCamera(dirLight);
    }
  } else {
    const cam = light.shadow.camera as THREE.PerspectiveCamera;
    if (opts.near !== undefined) cam.near = Math.max(0.05, finiteOr(opts.near, 0.1));
    if (opts.bounds && opts.far === undefined) {
      if (opts.bounds instanceof THREE.Box3) _tmpBox.copy(opts.bounds);
      else _tmpBox.setFromObject(opts.bounds);
      if (!_tmpBox.isEmpty()) {
        const farFit = _tmpBox.distanceToPoint(light.position) + _tmpBox.getSize(_tmpVec).length() + padding;
        cam.far = Math.max(cam.near + 1, farFit);
      }
    } else if (opts.far !== undefined) {
      cam.far = Math.max(cam.near + 1, finiteOr(opts.far, 50));
    }
    cam.updateProjectionMatrix();
    light.shadow.bias = finiteOr(opts.bias, isSpot ? -0.0003 : -0.0005);
    light.shadow.normalBias = finiteOr(opts.normalBias, 0.004);
  }

  light.shadow.radius = Math.max(0, finiteOr(opts.radius, 2.5));
  light.shadow.intensity = clamp(finiteOr(opts.intensity, 1), 0, 1);

  const isStatic = opts.staticShadow === true || opts.autoUpdate === false;
  if (isStatic) {
    light.shadow.autoUpdate = false;
    light.shadow.needsUpdate = true;
  } else if (opts.autoUpdate === true) {
    light.shadow.autoUpdate = true;
    light.shadow.needsUpdate = true;
  }

  return {
    light,
    refresh() {
      light.shadow.needsUpdate = true;
    },
    snap(target?: ShadowVec3Like) {
      if (isDir) {
        snapShadowCamera(light as THREE.DirectionalLight, target);
      }
    },
  };
}

export function createCascadedSun(
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: CascadedSunOptions = {},
): CascadedSunHandle {
  const cascades = clamp(Math.round(finiteOr(opts.cascades, 2)), 2, 4);
  const maxFar = Math.max(5, finiteOr(opts.maxFar, 120));
  const shadowMapSize = clamp(Math.round(finiteOr(opts.shadowMapSize, 2048)), 256, 4096);
  const shadowBias = finiteOr(opts.shadowBias, -0.00025);
  const explicitNormalBias =
    opts.normalBias !== undefined && Number.isFinite(opts.normalBias)
      ? Math.max(0, opts.normalBias)
      : null;
  const shadowRadius = Math.max(0, finiteOr(opts.shadowRadius, 2));
  const intensity = Math.max(0, finiteOr(opts.intensity, 3));
  const lightNear = Math.max(0.05, finiteOr(opts.lightNear, 0.5));
  const lightFar = Math.max(lightNear + 10, finiteOr(opts.lightFar, 500));
  const lightMargin = Math.max(1, finiteOr(opts.lightMargin, 60));

  const lightDirection = new THREE.Vector3(-0.5, -1, -0.5).normalize();
  if (opts.direction) {
    readVec3(lightDirection, opts.direction);
    if (lightDirection.lengthSq() > 1e-10) lightDirection.normalize();
    else lightDirection.set(0, -1, 0);
  } else if (opts.sunDir) {
    readVec3(lightDirection, opts.sunDir).negate();
    if (lightDirection.lengthSq() > 1e-10) lightDirection.normalize();
    else lightDirection.set(0, -1, 0);
  }

  const csm = new CSM({
    parent: scene,
    camera,
    cascades,
    maxFar,
    mode: opts.mode ?? "practical",
    customSplitsCallback: opts.customSplitsCallback,
    shadowMapSize,
    shadowBias,
    lightDirection,
    lightIntensity: intensity,
    lightNear,
    lightFar,
    lightMargin,
  });
  activeCsmCount++;

  csm.fade = opts.fade ?? true;
  if (csm.fade) {
    csm.updateFrustums();
  }

  const baseColor = new THREE.Color(opts.color ?? 0xfff4e4);
  const applyCascadeTuning = () => {
    for (let i = 0; i < csm.lights.length; i++) {
      const light = csm.lights[i]!;
      light.color.copy(baseColor);
      light.shadow.radius = shadowRadius;
      const cam = light.shadow.camera;
      const worldW = Math.max(1, cam.right - cam.left);
      const texel = worldW / shadowMapSize;
      light.shadow.bias = shadowBias;
      const cascadeBias = clamp(1.25 * texel, 0.0015, 0.12);
      light.shadow.normalBias =
        explicitNormalBias !== null ? Math.max(explicitNormalBias, cascadeBias) : cascadeBias;
      light.target.updateMatrixWorld();
      light.updateMatrixWorld();
    }
  };
  applyCascadeTuning();

  const csmHookId = `cascaded-sun-${++csmHookSeq}`;
  const configuredMaterials = new Set<THREE.Material>();
  const csmMaterialEntries = new Map<
    THREE.Material,
    {
      hookHandle: MaterialHookHandle;
      hadOwnCompile: boolean;
      hadOwnKey: boolean;
    }
  >();
  let disposed = false;

  const setupMaterial = (material: THREE.Material) => {
    if (disposed || configuredMaterials.has(material)) return;
    const hadOwnCompile = Object.prototype.hasOwnProperty.call(material, "onBeforeCompile");
    const hadOwnKey = Object.prototype.hasOwnProperty.call(material, "customProgramCacheKey");
    const prevCompile = material.onBeforeCompile;
    csm.setupMaterial(material);
    const csmHook = material.onBeforeCompile;
    if (hadOwnCompile) {
      material.onBeforeCompile = prevCompile;
    } else {
      delete (material as { onBeforeCompile?: unknown }).onBeforeCompile;
    }
    const hookHandle = addMaterialHook(material, {
      id: csmHookId,
      key: `csm:${cascades}:${csm.fade ? 1 : 0}`,
      onBeforeCompile(shader, renderer) {
        if (!disposed) csmHook.call(material, shader, renderer);
      },
    });
    csmMaterialEntries.set(material, { hookHandle, hadOwnCompile, hadOwnKey });
    configuredMaterials.add(material);
    material.needsUpdate = true;
  };

  const setupScene = (root: THREE.Object3D = scene): number => {
    let count = 0;
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (
          m instanceof THREE.MeshStandardMaterial ||
          m instanceof THREE.MeshPhysicalMaterial ||
          m instanceof THREE.MeshPhongMaterial ||
          m instanceof THREE.MeshLambertMaterial
        ) {
          if (!configuredMaterials.has(m)) {
            setupMaterial(m);
            count++;
          }
        }
      }
    });
    return count;
  };

  const setDirection = (dir: ShadowVec3Like) => {
    if (disposed) return;
    readVec3(_tmpVec, dir);
    if (_tmpVec.lengthSq() > 1e-10) {
      csm.lightDirection.copy(_tmpVec).normalize();
    }
  };

  const setSunDirection = (sunDir: ShadowVec3Like) => {
    if (disposed) return;
    readVec3(_tmpVec, sunDir).negate();
    if (_tmpVec.lengthSq() > 1e-10) {
      csm.lightDirection.copy(_tmpVec).normalize();
    }
  };

  const setColor = (color: THREE.ColorRepresentation) => {
    if (disposed) return;
    baseColor.set(color);
    for (const light of csm.lights) {
      light.color.copy(baseColor);
    }
  };

  const setIntensity = (nextIntensity: number) => {
    if (disposed) return;
    const safe = Math.max(0, finiteOr(nextIntensity, 0));
    csm.lightIntensity = safe;
    for (const light of csm.lights) {
      light.intensity = safe;
    }
  };

  const updateFrustums = () => {
    if (disposed) return;
    csm.updateFrustums();
    applyCascadeTuning();
  };

  const update = () => {
    if (disposed) return;
    camera.updateMatrixWorld();
    csm.update();
    for (const light of csm.lights) {
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    csm.remove();
    for (const light of csm.lights) {
      disposeShadowRenderTargets(light.shadow);
      light.dispose();
    }
    const savedCurrent = new Map<
      THREE.Material,
      { compile: THREE.Material["onBeforeCompile"]; hasOwn: boolean }
    >();
    for (const mat of csmMaterialEntries.keys()) {
      savedCurrent.set(mat, {
        compile: mat.onBeforeCompile,
        hasOwn: Object.prototype.hasOwnProperty.call(mat, "onBeforeCompile"),
      });
    }
    csm.dispose();
    for (const [mat, snap] of savedCurrent) {
      if (snap.hasOwn) {
        mat.onBeforeCompile = snap.compile;
      }
    }
    for (const [mat, entry] of csmMaterialEntries) {
      entry.hookHandle.detach();
      if (
        !entry.hadOwnCompile &&
        mat.onBeforeCompile === THREE.Material.prototype.onBeforeCompile &&
        Object.prototype.hasOwnProperty.call(mat, "onBeforeCompile")
      ) {
        delete (mat as { onBeforeCompile?: unknown }).onBeforeCompile;
      }
      if (
        !entry.hadOwnKey &&
        mat.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey &&
        Object.prototype.hasOwnProperty.call(mat, "customProgramCacheKey")
      ) {
        delete (mat as { customProgramCacheKey?: unknown }).customProgramCacheKey;
      }
      mat.needsUpdate = true;
    }
    csmMaterialEntries.clear();
    configuredMaterials.clear();
    activeCsmCount = Math.max(0, activeCsmCount - 1);
    if (activeCsmCount === 0) {
      THREE.ShaderChunk.lights_fragment_begin = ORIGINAL_LIGHTS_FRAGMENT_BEGIN;
      THREE.ShaderChunk.lights_pars_begin = ORIGINAL_LIGHTS_PARS_BEGIN;
      reapplyShareSkyLightShaderPatchIfActive();
    }
  };

  return {
    csm,
    lights: csm.lights,
    cascades,
    setupMaterial,
    setupScene,
    setDirection,
    setSunDirection,
    setColor,
    setIntensity,
    updateFrustums,
    update,
    dispose,
  };
}

export interface ShadowCastHierarchyOptions {
  minCastRadius?: number;
  minRadius?: number;
  excludeFromGIBake?: boolean;
  receiveShadowOnSmall?: boolean;
  forceEnableLarge?: boolean;
}

export interface ShadowCastHierarchyResult {
  total: number;
  casters: number;
  excluded: number;
}

const _hColX = new THREE.Vector3();
const _hColY = new THREE.Vector3();
const _hColZ = new THREE.Vector3();
const _hInstMat = new THREE.Matrix4();
const _hCombMat = new THREE.Matrix4();

function maxMatrixScale(m: THREE.Matrix4): number {
  const e = m.elements;
  _hColX.set(e[0]!, e[1]!, e[2]!);
  _hColY.set(e[4]!, e[5]!, e[6]!);
  _hColZ.set(e[8]!, e[9]!, e[10]!);
  return Math.max(_hColX.length(), _hColY.length(), _hColZ.length());
}

export function applyShadowCastHierarchy(
  root: THREE.Object3D,
  opts: ShadowCastHierarchyOptions = {},
): ShadowCastHierarchyResult {
  const minRadius = Math.max(
    0,
    finiteOr(opts.minCastRadius ?? opts.minRadius, 0.08),
  );
  const excludeFromGIBake = opts.excludeFromGIBake !== false;
  const forceEnableLarge = opts.forceEnableLarge !== false;
  root.updateWorldMatrix(true, true);

  let total = 0;
  let casters = 0;
  let excluded = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    total++;
    const geo = obj.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const baseRadius = geo.boundingSphere ? geo.boundingSphere.radius : 0;

    let worldScale = maxMatrixScale(obj.matrixWorld);
    if (obj instanceof THREE.InstancedMesh && obj.count > 0) {
      let maxInstScale = 0;
      const sampleCap = Math.min(obj.count, 32);
      for (let i = 0; i < sampleCap; i++) {
        obj.getMatrixAt(i, _hInstMat);
        _hCombMat.multiplyMatrices(obj.matrixWorld, _hInstMat);
        maxInstScale = Math.max(maxInstScale, maxMatrixScale(_hCombMat));
      }
      if (maxInstScale > 0) worldScale = maxInstScale;
    }

    const radius = baseRadius * worldScale;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const skipAutoEnable =
      obj.userData?.keepOutOfDepthPasses === true ||
      obj.userData?.skipDepthPass === true ||
      obj.userData?.noShadowCast === true ||
      (mats.length > 0 &&
        mats.every(
          (m) =>
            m instanceof THREE.Material &&
            (m.transparent || (m instanceof THREE.MeshPhysicalMaterial && m.transmission > 0)),
        ));
    if (radius < minRadius) {
      obj.castShadow = false;
      if (excludeFromGIBake) {
        obj.userData.excludeFromGIBake = true;
      }
      if (opts.receiveShadowOnSmall !== undefined) {
        obj.receiveShadow = opts.receiveShadowOnSmall;
      }
      excluded++;
    } else if (skipAutoEnable) {
      if (obj.userData?.noShadowCast === true) obj.castShadow = false;
      if (obj.castShadow) casters++;
      else excluded++;
    } else {
      if (forceEnableLarge) {
        obj.castShadow = true;
      }
      if (excludeFromGIBake && obj.userData.excludeFromGIBake === true) {
        delete obj.userData.excludeFromGIBake;
      }
      if (obj.castShadow) casters++;
      else excluded++;
    }
  });

  return { total, casters, excluded };
}

export interface SplitShadowRigOptions {
  scene?: THREE.Scene;
  direction?: ShadowVec3Like;
  sunDir?: ShadowVec3Like;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  staticBounds?: THREE.Box3 | THREE.Object3D;
  staticExtent?: number;
  staticMapSize?: number;
  dynamicExtent?: number;
  dynamicMapSize?: number;
  dynamicTarget?: ShadowVec3Like;
  staticBias?: number;
  staticNormalBias?: number;
  dynamicBias?: number;
  dynamicNormalBias?: number;
  radius?: number;
  distance?: number;
  snap?: boolean;
  shareSkyLight?: boolean;
}

export interface SplitShadowRigHandle {
  staticLight: THREE.DirectionalLight;
  dynamicLight: THREE.DirectionalLight;
  staticHandle: ShadowLightHandle<THREE.DirectionalLight>;
  dynamicHandle: ShadowLightHandle<THREE.DirectionalLight>;
  refreshStatic(): void;
  trackDynamicTarget(target: ShadowVec3Like | THREE.Object3D, extent?: number): void;
  setSunDirection(sunDir: ShadowVec3Like): void;
  dispose(): void;
}

export function createSplitShadowRig(opts: SplitShadowRigOptions = {}): SplitShadowRigHandle {
  const color = opts.color ?? 0xfff4e4;
  const intensity = Math.max(0, finiteOr(opts.intensity, 3));
  const dist = Math.max(2, finiteOr(opts.distance, 30));
  const useShare = opts.shareSkyLight !== false;
  if (useShare) shareSkyLight();

  const sunFrom = new THREE.Vector3(0.45, 0.85, 0.4).normalize();
  if (opts.sunDir) {
    readVec3(sunFrom, opts.sunDir);
    if (sunFrom.lengthSq() > 1e-8) sunFrom.normalize();
    else sunFrom.set(0.45, 0.85, 0.4).normalize();
  } else if (opts.direction) {
    readVec3(sunFrom, opts.direction).negate();
    if (sunFrom.lengthSq() > 1e-8) sunFrom.normalize();
    else sunFrom.set(0.45, 0.85, 0.4).normalize();
  }

  const dynamicLight = new THREE.DirectionalLight(color, intensity);
  dynamicLight.name = "split-shadow-dynamic";
  const staticLight = new THREE.DirectionalLight(color, intensity);
  staticLight.name = "split-shadow-static";

  const dynCenter = new THREE.Vector3();
  if (opts.dynamicTarget) readVec3(dynCenter, opts.dynamicTarget);
  dynamicLight.target.position.copy(dynCenter);
  dynamicLight.position.copy(dynCenter).addScaledVector(sunFrom, dist);
  dynamicLight.updateMatrixWorld();
  dynamicLight.target.updateMatrixWorld();

  staticLight.target.position.set(0, 0, 0);
  staticLight.position.copy(sunFrom).multiplyScalar(dist);
  staticLight.updateMatrixWorld();
  staticLight.target.updateMatrixWorld();

  const dynamicExtent = Math.max(0.5, finiteOr(opts.dynamicExtent, 4.5));
  const staticExtent = Math.max(dynamicExtent, finiteOr(opts.staticExtent, 24));
  const dynamicDepthHalf = Math.min(dist - 0.5, Math.max(dynamicExtent * 2, 12));
  const dynamicNear = Math.max(0.5, dist - dynamicDepthHalf);
  const dynamicFar = Math.max(dynamicNear + 1, 2 * dist - dynamicNear);
  const dynamicHandle = configureShadowLight(dynamicLight, {
    castShadow: true,
    autoUpdate: true,
    extent: dynamicExtent,
    near: dynamicNear,
    far: dynamicFar,
    mapSize: opts.dynamicMapSize ?? 2048,
    bias: opts.dynamicBias,
    normalBias: opts.dynamicNormalBias,
    radius: opts.radius ?? 2.0,
    snap: opts.snap ?? true,
  });
  const staticDepthHalf = Math.min(dist - 0.5, Math.max(staticExtent * 2, 24));
  const staticNear = Math.max(0.5, dist - staticDepthHalf);
  const staticFar = Math.max(staticNear + 1, 2 * dist - staticNear);
  const staticHandle = configureShadowLight(staticLight, {
    castShadow: true,
    staticShadow: true,
    bounds: opts.staticBounds,
    ...(opts.staticBounds ? {} : { extent: staticExtent, near: staticNear, far: staticFar }),
    mapSize: opts.staticMapSize ?? 2048,
    bias: opts.staticBias,
    normalBias: opts.staticNormalBias,
    radius: opts.radius ?? 2.0,
    snap: opts.snap ?? true,
  });

  if (opts.scene) {
    opts.scene.add(dynamicLight, dynamicLight.target, staticLight, staticLight.target);
  }

  let disposed = false;

  const trackDynamicTarget = (target: ShadowVec3Like | THREE.Object3D, extent?: number) => {
    if (disposed) return;
    if (target instanceof THREE.Object3D) {
      target.updateWorldMatrix(true, false);
      target.getWorldPosition(_tmpTarget);
    } else {
      readVec3(_tmpTarget, target);
    }
    _tmpForward.subVectors(dynamicLight.position, dynamicLight.target.position);
    const curDist = _tmpForward.length() > 1e-5 ? _tmpForward.length() : dist;
    if (_tmpForward.lengthSq() > 1e-10) _tmpForward.normalize();
    else _tmpForward.copy(sunFrom);

    dynamicLight.target.position.copy(_tmpTarget);
    dynamicLight.position.copy(_tmpTarget).addScaledVector(_tmpForward, curDist);
    if (extent !== undefined && Number.isFinite(extent) && extent >= 0.5) {
      const cam = dynamicLight.shadow.camera;
      cam.left = -extent;
      cam.right = extent;
      cam.bottom = -extent;
      cam.top = extent;
      cam.updateProjectionMatrix();
    }
    if (opts.snap !== false) {
      snapShadowCamera(dynamicLight, _tmpTarget);
    } else {
      dynamicLight.updateMatrixWorld();
      dynamicLight.target.updateMatrixWorld();
    }
  };

  const setSunDirection = (dir: ShadowVec3Like) => {
    if (disposed) return;
    readVec3(sunFrom, dir);
    if (sunFrom.lengthSq() > 1e-8) sunFrom.normalize();
    else return;
    for (const l of [dynamicLight, staticLight]) {
      const d = Math.max(2, l.position.distanceTo(l.target.position));
      l.position.copy(l.target.position).addScaledVector(sunFrom, d);
      l.updateMatrixWorld();
    }
    staticHandle.refresh();
  };

  return {
    staticLight,
    dynamicLight,
    staticHandle,
    dynamicHandle,
    refreshStatic() {
      if (!disposed) staticHandle.refresh();
    },
    trackDynamicTarget,
    setSunDirection,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (useShare) unshareSkyLight();
      dynamicLight.removeFromParent();
      dynamicLight.target.removeFromParent();
      staticLight.removeFromParent();
      staticLight.target.removeFromParent();
      disposeShadowRenderTargets(dynamicLight.shadow);
      disposeShadowRenderTargets(staticLight.shadow);
      dynamicLight.dispose();
      staticLight.dispose();
    },
  };
}
