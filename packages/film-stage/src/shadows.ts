import * as THREE from "three";
import { CSM, type CSMMode } from "three/addons/csm/CSM.js";

import type { Vec3 } from "./lights-meta";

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

const ORIGINAL_LIGHTS_FRAGMENT_BEGIN = THREE.ShaderChunk.lights_fragment_begin;
const ORIGINAL_LIGHTS_PARS_BEGIN = THREE.ShaderChunk.lights_pars_begin;
let activeCsmCount = 0;

const ORIGINAL_SHADOWMAP_PARS_FRAGMENT = THREE.ShaderChunk.shadowmap_pars_fragment;

interface StablePCFConfig {
  samples: number;
  radiusScale: number;
}

interface PCSSConfig {
  lightSize: number;
  blockerSamples: number;
  pcfSamples: number;
  minPenumbra: number;
  maxPenumbra: number;
}

let activeStablePcf: StablePCFConfig | null = null;
let activePcss: PCSSConfig | null = null;

const GLSL_SHADOW_PCG_HELPERS = `
uint fsShadowPcg1d( uint v ) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u;
  return ( word >> 22u ) ^ word;
}
float fsShadowHash( vec2 p ) {
  uvec2 q = uvec2( ivec2( floor( p ) ) );
  return float( fsShadowPcg1d( q.x + fsShadowPcg1d( q.y ) ) >> 8u ) * ( 1.0 / 16777216.0 );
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
    float phi = fsShadowHash( gl_FragCoord.xy ) * 6.283185307179586;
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
    float phi = fsShadowHash( gl_FragCoord.xy ) * 6.283185307179586;
    float radiusMul = max( shadowRadius, 0.25 );
    float lightWidth = ${lightSize} * radiusMul;
    float searchRadius = clamp( lightWidth, ${minPenumbra}, ${maxPenumbra} );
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

export function configureShadowLight<T extends ShadowCastingLight>(
  light: T,
  opts: ShadowLightConfig = {},
): ShadowLightHandle<T> {
  const isDir = (light as THREE.DirectionalLight).isDirectionalLight === true;
  const isSpot = (light as THREE.SpotLight).isSpotLight === true;

  light.castShadow = opts.castShadow ?? true;
  const defaultMap = isDir ? 2048 : 1024;
  if (Array.isArray(opts.mapSize)) {
    light.shadow.mapSize.set(
      Math.max(64, Math.round(opts.mapSize[0])),
      Math.max(64, Math.round(opts.mapSize[1])),
    );
  } else {
    const mapSize = Math.max(64, Math.round(finiteOr(opts.mapSize as number | undefined, defaultMap)));
    light.shadow.mapSize.set(mapSize, mapSize);
  }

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
    const width = Math.max(1, cam.right - cam.left);
    const depthRange = Math.max(1, cam.far - cam.near);
    const texel = width / Math.max(64, dirLight.shadow.mapSize.x);
    dirLight.shadow.bias = finiteOr(opts.bias, -clamp(0.025 / depthRange, 0.00008, 0.0012));
    dirLight.shadow.normalBias = finiteOr(opts.normalBias, clamp(1.25 * texel, 0.008, 0.08));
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
    light.shadow.normalBias = finiteOr(opts.normalBias, 0.02);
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
  const baseNormalBias = Math.max(0, finiteOr(opts.normalBias, 0.025));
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
      light.shadow.normalBias = Math.max(baseNormalBias, clamp(1.35 * texel, 0.01, 0.14));
      light.target.updateMatrixWorld();
    }
  };
  applyCascadeTuning();

  const configuredMaterials = new Set<THREE.Material>();
  const savedOnBeforeCompile = new Map<
    THREE.Material,
    { prev: THREE.Material["onBeforeCompile"]; installed: THREE.Material["onBeforeCompile"] }
  >();
  let disposed = false;

  const setupMaterial = (material: THREE.Material) => {
    if (disposed || configuredMaterials.has(material)) return;
    const prev = material.onBeforeCompile;
    csm.setupMaterial(material);
    const csmHook = material.onBeforeCompile;
    if (typeof prev === "function" && prev !== THREE.Material.prototype.onBeforeCompile) {
      material.onBeforeCompile = function (shader, renderer) {
        prev.call(this, shader, renderer);
        csmHook.call(this, shader, renderer);
      };
    }
    savedOnBeforeCompile.set(material, { prev, installed: material.onBeforeCompile });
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
      light.shadow.map?.dispose();
      light.dispose();
    }
    const toRestore: [THREE.Material, THREE.Material["onBeforeCompile"]][] = [];
    for (const [mat, entry] of savedOnBeforeCompile) {
      if (mat.onBeforeCompile === entry.installed && typeof entry.prev === "function") {
        toRestore.push([mat, entry.prev]);
      }
    }
    csm.dispose();
    for (const [mat, prev] of toRestore) {
      if (prev !== THREE.Material.prototype.onBeforeCompile) {
        mat.onBeforeCompile = prev;
      }
    }
    for (const mat of savedOnBeforeCompile.keys()) {
      mat.needsUpdate = true;
    }
    savedOnBeforeCompile.clear();
    configuredMaterials.clear();
    activeCsmCount = Math.max(0, activeCsmCount - 1);
    if (activeCsmCount === 0) {
      THREE.ShaderChunk.lights_fragment_begin = ORIGINAL_LIGHTS_FRAGMENT_BEGIN;
      THREE.ShaderChunk.lights_pars_begin = ORIGINAL_LIGHTS_PARS_BEGIN;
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
