import * as THREE from "three";

import { attachMaterialShaderHook } from "./skin";

export type FabricWeaveKind = "twill" | "plain" | "knit" | "denim";

export interface FabricWeaveOptions {
  kind?: FabricWeaveKind;
  repeat?: number;
  normalScale?: number;
  sheen?: number;
  sheenRoughness?: number;
  sheenColor?: THREE.ColorRepresentation;
  textureSize?: number;
}

export interface FabricWeaveHandle {
  readonly materials: THREE.MeshStandardMaterial[];
  readonly normalMap: THREE.DataTexture;
  dispose(): void;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function pcgUint(n: number): number {
  let state = (Math.imul(n | 0, 747796405) + 2891336453) >>> 0;
  const shift = ((state >>> 28) + 4) >>> 0;
  let word = Math.imul((state >>> shift) ^ state, 277803737) >>> 0;
  word = ((word >>> 22) ^ word) >>> 0;
  return word;
}

const weaveTextureCache = new Map<string, THREE.DataTexture>();

function weaveHeight(kind: FabricWeaveKind, u: number, v: number): number {
  const tau = Math.PI * 2;
  if (kind === "plain") {
    const gx = Math.floor(u * 8);
    const gy = Math.floor(v * 8);
    const fx = u * 8 - gx;
    const fy = v * 8 - gy;
    const warp = Math.sin(fx * Math.PI);
    const weft = Math.sin(fy * Math.PI);
    const over = (gx + gy) % 2 === 0;
    return over ? 0.55 * warp + 0.25 * weft : 0.25 * warp + 0.55 * weft;
  }
  if (kind === "twill") {
    const diag = (u * 8 + v * 8) % 4;
    const ridge = Math.sin((diag / 4) * tau) * 0.5 + 0.5;
    const thread = Math.sin(u * 16 * tau) * 0.18 + Math.sin(v * 16 * tau) * 0.18;
    return 0.5 + (ridge - 0.5) * 0.65 + thread;
  }
  if (kind === "denim") {
    const diag = (u * 12 + v * 6) % 4;
    const twill31 = diag < 3 ? Math.sin((diag / 3) * Math.PI) : 0.18;
    const slub = ((pcgUint(Math.floor(u * 32) * 31 + Math.floor(v * 8)) / 4294967296) - 0.5) * 0.14;
    const rib = Math.sin(v * 24 * tau) * 0.15;
    return clamp(0.25 + twill31 * 0.62 + rib + slub, 0, 1);
  }
  const col = (u * 6) % 1;
  const row = (v * 8) % 1;
  const vShape = Math.abs(col - 0.5) * 2;
  const loop = Math.sin(((row + vShape * 0.45) % 1) * Math.PI);
  const wale = Math.sin(col * Math.PI);
  return clamp(0.2 + loop * 0.55 + wale * 0.25, 0, 1);
}

export function bakeFabricWeaveNormalMap(
  kind: FabricWeaveKind = "plain",
  size = 128,
): THREE.DataTexture {
  const s = Math.max(16, Math.round(size));
  const key = `${kind}:${s}`;
  const cached = weaveTextureCache.get(key);
  if (cached) return cached;

  const heights = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      heights[y * s + x] = weaveHeight(kind, x / s, y / s);
    }
  }

  const data = new Uint8Array(s * s * 4);
  const strength = kind === "knit" ? 2.4 : kind === "denim" ? 2.1 : 1.75;
  for (let y = 0; y < s; y++) {
    const ym = (y - 1 + s) % s;
    const yp = (y + 1) % s;
    for (let x = 0; x < s; x++) {
      const xm = (x - 1 + s) % s;
      const xp = (x + 1) % s;
      const dx = (heights[y * s + xp]! - heights[y * s + xm]!) * strength;
      const dy = (heights[yp * s + x]! - heights[ym * s + x]!) * strength;
      const len = Math.hypot(-dx, -dy, 1);
      const nx = -dx / len;
      const ny = -dy / len;
      const nz = 1 / len;
      const idx = (y * s + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, s, s, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  weaveTextureCache.set(key, tex);
  return tex;
}

function isClothMesh(mesh: THREE.Mesh, material: THREE.Material): boolean {
  const kind = mesh.userData?.MhObjectType;
  if (kind === "Clothes") return true;
  if (
    kind === "Basemesh" ||
    kind === "Hair" ||
    kind === "Eyebrows" ||
    kind === "Eyelashes" ||
    kind === "Eyes" ||
    kind === "Teeth" ||
    kind === "Tongue"
  ) {
    return false;
  }
  return !/body|skin|head|face|hair|brow|lash|eye|cornea|iris|teeth|tooth|tongue|opacity/i.test(
    material.name,
  );
}

function collectClothMaterials(
  target: THREE.Material | THREE.Object3D,
): THREE.MeshStandardMaterial[] {
  const set = new Set<THREE.MeshStandardMaterial>();
  if (target instanceof THREE.Material) {
    if (target instanceof THREE.MeshStandardMaterial) set.add(target);
    return [...set];
  }
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    const mats = Array.isArray(target.material) ? target.material : [target.material];
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial) set.add(mat);
    }
    return [...set];
  }
  target.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial && isClothMesh(obj, mat)) set.add(mat);
    }
  });
  return [...set];
}

const WEAVE_VERTEX_PARS = `
#include <common>
varying vec2 vFabricUv;
`;

const WEAVE_VERTEX_PROJECT = `
#include <project_vertex>
vFabricUv = uv;
`;

const WEAVE_FRAGMENT_PARS = `
#include <common>
uniform sampler2D uFabricWeaveMap;
uniform float uFabricRepeat;
uniform float uFabricNormalScale;
varying vec2 vFabricUv;

mat3 raFabricTbn( vec3 eyePos, vec3 surfNorm, vec2 uvCoord ) {
  vec3 q0 = dFdx( eyePos );
  vec3 q1 = dFdy( eyePos );
  vec2 st0 = dFdx( uvCoord );
  vec2 st1 = dFdy( uvCoord );
  vec3 q1p = cross( q1, surfNorm );
  vec3 q0p = cross( surfNorm, q0 );
  vec3 T = q1p * st0.x + q0p * st1.x;
  vec3 B = q1p * st0.y + q0p * st1.y;
  float det = max( dot( T, T ), dot( B, B ) );
  float invScale = det > 1e-10 ? inversesqrt( det ) : 0.0;
  return mat3( T * invScale, B * invScale, surfNorm );
}
`;

const WEAVE_NORMAL_PATCH = `
#include <normal_fragment_maps>
{
  vec3 raWeaveN = texture2D( uFabricWeaveMap, vFabricUv * uFabricRepeat ).xyz * 2.0 - 1.0;
  raWeaveN.xy *= uFabricNormalScale;
  raWeaveN.z = max( raWeaveN.z, 0.05 );
  mat3 raFabTbn = raFabricTbn( -vViewPosition, normal, vFabricUv );
  normal = normalize( raFabTbn * normalize( raWeaveN ) );
}
`;

export function applyFabricWeave(
  materialOrRoot: THREE.Material | THREE.Object3D,
  opts: FabricWeaveOptions = {},
): FabricWeaveHandle {
  const kind = opts.kind ?? "plain";
  const repeat = clamp(opts.repeat ?? 28, 1, 256);
  const normalScale = clamp(opts.normalScale ?? 0.45, 0, 2);
  const normalMap = bakeFabricWeaveNormalMap(kind, opts.textureSize ?? 128);
  const materials = collectClothMaterials(materialOrRoot);
  const detachers: (() => void)[] = [];

  for (const mat of materials) {
    if (mat instanceof THREE.MeshPhysicalMaterial) {
      if (opts.sheen !== undefined) {
        if (opts.sheen > 0 && mat.sheen < opts.sheen) mat.sheen = clamp(opts.sheen, 0, 1);
      } else if (mat.sheen < 0.35) {
        mat.sheen = 0.35;
      }
      if (mat.sheen > 0) {
        if (opts.sheenRoughness !== undefined) {
          mat.sheenRoughness = clamp(opts.sheenRoughness, 0.05, 1);
        } else if (mat.sheenRoughness <= 0) {
          mat.sheenRoughness = 0.78;
        }
        if (opts.sheenColor !== undefined) {
          mat.sheenColor.set(opts.sheenColor);
        } else if (mat.sheenColor.r + mat.sheenColor.g + mat.sheenColor.b < 1e-4) {
          mat.sheenColor.copy(mat.color).lerp(new THREE.Color(0xdadada), 0.5);
        }
      }
    }

    const uniforms = {
      uFabricWeaveMap: { value: normalMap },
      uFabricRepeat: { value: repeat },
      uFabricNormalScale: { value: normalScale },
    };

    const detach = attachMaterialShaderHook(
      mat,
      "real-actor-fabric-weave",
      `ra-fabric-${kind}-v1`,
      (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", WEAVE_VERTEX_PARS)
          .replace("#include <project_vertex>", WEAVE_VERTEX_PROJECT);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", WEAVE_FRAGMENT_PARS)
          .replace("#include <normal_fragment_maps>", WEAVE_NORMAL_PATCH);
      },
    );
    detachers.push(detach);
  }

  return {
    materials,
    normalMap,
    dispose() {
      for (const detach of detachers) detach();
      detachers.length = 0;
    },
  };
}

export interface WetSkinAndRainOptions {
  wetness?: number;
  porosity?: number;
  dripSpeed?: number;
  dripDensity?: number;
  dripStrength?: number;
}

export interface WetSkinAndRainHandle {
  readonly materials: THREE.MeshStandardMaterial[];
  update(t: number): void;
  setWetness(value: number): void;
  dispose(): void;
}

const RAIN_VERTEX_PARS = `
#include <common>
varying vec3 vRainWorldPos;
varying vec3 vRainWorldNormal;
`;

const RAIN_VERTEX_PROJECT = `
#include <project_vertex>
vec4 raRainWp = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  raRainWp = batchingMatrix * raRainWp;
#endif
#ifdef USE_INSTANCING
  raRainWp = instanceMatrix * raRainWp;
#endif
raRainWp = modelMatrix * raRainWp;
vRainWorldPos = raRainWp.xyz;
vec3 raRainN = objectNormal;
#ifdef USE_BATCHING
  raRainN = mat3( batchingMatrix ) * raRainN;
#endif
#ifdef USE_INSTANCING
  raRainN = mat3( instanceMatrix ) * raRainN;
#endif
vRainWorldNormal = normalize( mat3( modelMatrix ) * raRainN );
`;

const RAIN_FRAGMENT_PARS = `
#include <common>
uniform float uRainTime;
uniform float uRainWetness;
uniform float uRainPorosity;
uniform float uRainDripSpeed;
uniform float uRainDripDensity;
uniform float uRainDripStrength;
varying vec3 vRainWorldPos;
varying vec3 vRainWorldNormal;

float raRainTrailMask = 0.0;

uint raRainPcg( uint v ) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u;
  return ( word >> 22u ) ^ word;
}

float raRainHash21( ivec2 p ) {
  uint h = raRainPcg( uint( p.x ) ^ raRainPcg( uint( p.y ) * 1664525u + 1013904223u ) );
  return float( h ) * ( 1.0 / 4294967296.0 );
}

vec3 raRainDropField( vec3 worldPos, vec3 worldNorm, float timeVal, float density, float speed ) {
  vec2 planar = abs( worldNorm.x ) > abs( worldNorm.z ) ? worldPos.zy : worldPos.xy;
  vec2 scaled = vec2( planar.x * density, planar.y * density * 0.42 );
  vec2 colId = floor( scaled );
  float colSeed = raRainHash21( ivec2( int( colId.x ), 17 ) );
  float colSpeed = speed * ( 0.65 + 0.7 * colSeed );
  float flowY = scaled.y + timeVal * colSpeed + colSeed * 9.3;
  ivec2 cell = ivec2( int( colId.x ), int( floor( flowY ) ) );
  vec2 local = vec2( fract( scaled.x ) - 0.5, fract( flowY ) );
  float wiggle = ( raRainHash21( cell ) - 0.5 ) * 0.28 + sin( scaled.y * 5.0 + colSeed * 6.283185 ) * 0.07;
  float dx = local.x - wiggle;
  float headY = 0.22;
  vec2 toHead = vec2( dx, ( local.y - headY ) * 1.45 );
  float headDist = length( toHead );
  float drop = 1.0 - smoothstep( 0.04, 0.22, headDist );
  float trailWidth = 1.0 - smoothstep( 0.02, 0.11, abs( dx ) );
  float trailLen = smoothstep( headY, headY + 0.68, local.y ) * ( 1.0 - smoothstep( 0.85, 1.0, local.y ) );
  float slopeMask = smoothstep( 0.05, 0.65, 1.0 - abs( worldNorm.y ) );
  float height = ( drop * 1.0 + trailWidth * trailLen * 0.35 ) * slopeMask;
  float wetTrail = saturate( drop + trailWidth * trailLen * 0.75 ) * slopeMask;
  return vec3( dx * drop, ( local.y - headY ) * drop, wetTrail + height * 0.001 );
}

vec3 raRainPerturbNormal( vec3 surfPos, vec3 surfNorm, float hVal, float strength, float faceDir ) {
  vec3 dPx = dFdx( surfPos );
  vec3 dPy = dFdy( surfPos );
  float dHx = dFdx( hVal ) * strength;
  float dHy = dFdy( hVal ) * strength;
  vec3 r1 = cross( dPy, surfNorm );
  vec3 r2 = cross( surfNorm, dPx );
  float det = dot( dPx, r1 ) * faceDir;
  float absDet = abs( det );
  if ( absDet < 1e-9 ) return surfNorm;
  vec3 grad = sign( det ) * ( dHx * r1 + dHy * r2 );
  float maxGrad = absDet * 0.45;
  float gradLen = length( grad );
  if ( gradLen > maxGrad ) grad *= maxGrad / gradLen;
  return normalize( absDet * surfNorm - grad );
}
`;

const RAIN_COLOR_PATCH = `
#include <color_fragment>
{
  vec3 raRainEval = raRainDropField( vRainWorldPos, normalize( vRainWorldNormal ), uRainTime, uRainDripDensity, uRainDripSpeed );
  raRainTrailMask = raRainEval.z * saturate( uRainWetness );
  float raUpWet = smoothstep( 0.15, 0.85, normalize( vRainWorldNormal ).y ) * 0.25;
  float raLocalWet = saturate( uRainWetness + raRainTrailMask * 0.35 + raUpWet * uRainWetness );
  float raDarkExp = mix( 1.0, 1.85, saturate( uRainPorosity ) * raLocalWet );
  diffuseColor.rgb = pow( max( diffuseColor.rgb, vec3( 0.0 ) ), vec3( raDarkExp ) );
}
`;

const RAIN_ROUGHNESS_PATCH = `
#include <roughnessmap_fragment>
{
  float raWetMix = saturate( uRainWetness * 0.82 + raRainTrailMask * 0.45 );
  roughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.11 ), raWetMix );
}
`;

const RAIN_NORMAL_PATCH = `
#include <normal_fragment_maps>
if ( uRainDripStrength > 1e-4 && uRainWetness > 1e-4 ) {
  normal = raRainPerturbNormal( -vViewPosition, normal, raRainTrailMask, uRainDripStrength * uRainWetness * 0.75, faceDirection );
}
`;

export function applyWetSkinAndRain(
  personOrMat: THREE.Object3D | THREE.Material,
  opts: WetSkinAndRainOptions = {},
): WetSkinAndRainHandle {
  const materials: THREE.MeshStandardMaterial[] = [];
  const seen = new Set<THREE.MeshStandardMaterial>();

  if (personOrMat instanceof THREE.Material) {
    if (personOrMat instanceof THREE.MeshStandardMaterial) materials.push(personOrMat);
  } else {
    personOrMat.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const kind = obj.userData?.MhObjectType;
      if (kind === "Eyes" || kind === "Teeth" || kind === "Tongue") return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (
          mat instanceof THREE.MeshStandardMaterial &&
          !seen.has(mat) &&
          !/eye|cornea|iris|teeth|tooth|tongue/i.test(mat.name)
        ) {
          seen.add(mat);
          materials.push(mat);
        }
      }
    });
  }

  const uniforms = {
    uRainTime: { value: 0 },
    uRainWetness: { value: clamp(opts.wetness ?? 0.75, 0, 1) },
    uRainPorosity: { value: clamp(opts.porosity ?? 0.55, 0, 1) },
    uRainDripSpeed: { value: clamp(opts.dripSpeed ?? 0.45, 0, 10) },
    uRainDripDensity: { value: clamp(opts.dripDensity ?? 18, 2, 128) },
    uRainDripStrength: { value: clamp(opts.dripStrength ?? 0.55, 0, 2) },
  };

  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    const detach = attachMaterialShaderHook(mat, "real-actor-wet-rain", "ra-wet-rain-v1", (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", RAIN_VERTEX_PARS)
        .replace("#include <project_vertex>", RAIN_VERTEX_PROJECT);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", RAIN_FRAGMENT_PARS)
        .replace("#include <color_fragment>", RAIN_COLOR_PATCH)
        .replace("#include <roughnessmap_fragment>", RAIN_ROUGHNESS_PATCH)
        .replace("#include <normal_fragment_maps>", RAIN_NORMAL_PATCH);
    });
    detachers.push(detach);
  }

  return {
    materials,
    update(t: number) {
      uniforms.uRainTime.value = Number.isFinite(t) ? t : 0;
    },
    setWetness(value: number) {
      uniforms.uRainWetness.value = clamp(value, 0, 1);
    },
    dispose() {
      for (const detach of detachers) detach();
      detachers.length = 0;
    },
  };
}

export interface ColdBreathOptions {
  anchor?: THREE.Object3D | string;
  localOffset?: [number, number, number];
  breathRate?: number;
  phaseOffset?: number;
  intensity?: number;
  puffCount?: number;
  color?: THREE.ColorRepresentation;
  wind?: [number, number, number];
}

export interface ColdBreathHandle {
  readonly group: THREE.Group;
  update(t: number): void;
  setIntensity(value: number): void;
  dispose(): void;
}

const BREATH_VERTEX_SHADER = `
in vec3 aPuffOffset;
in float aPuffScale;
in float aPuffAlpha;
in float aPuffSeed;
out vec2 vPuffUv;
out float vPuffAlpha;
out float vPuffSeed;

void main() {
  vPuffUv = uv;
  vPuffAlpha = aPuffAlpha;
  vPuffSeed = aPuffSeed;
  vec4 mvCenter = modelViewMatrix * vec4( aPuffOffset, 1.0 );
  mvCenter.xy += position.xy * aPuffScale;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const BREATH_FRAGMENT_SHADER = `
precision highp float;
uniform vec3 uBreathColor;
uniform float uBreathIntensity;
in vec2 vPuffUv;
in float vPuffAlpha;
in float vPuffSeed;
out vec4 fragColor;

uint raBreathPcg( uint v ) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u;
  return ( word >> 22u ) ^ word;
}

float raBreathHash21( ivec2 p ) {
  uint h = raBreathPcg( uint( p.x ) ^ raBreathPcg( uint( p.y ) * 1664525u + 1013904223u ) );
  return float( h ) * ( 1.0 / 4294967296.0 );
}

float raBreathNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  ivec2 ip = ivec2( i );
  float a = raBreathHash21( ip );
  float b = raBreathHash21( ip + ivec2( 1, 0 ) );
  float c = raBreathHash21( ip + ivec2( 0, 1 ) );
  float d = raBreathHash21( ip + ivec2( 1, 1 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

void main() {
  vec2 centered = vPuffUv * 2.0 - 1.0;
  float r2 = dot( centered, centered );
  if ( r2 >= 1.0 ) discard;
  float radial = pow( max( 1.0 - r2, 0.0 ), 1.75 );
  vec2 nUv = vPuffUv * 3.4 + vec2( vPuffSeed * 13.7, vPuffSeed * 7.3 );
  float wisp = raBreathNoise( nUv ) * 0.65 + raBreathNoise( nUv * 2.3 + vec2( 4.1, 2.7 ) ) * 0.35;
  float alpha = radial * smoothstep( 0.18, 0.88, wisp ) * vPuffAlpha * uBreathIntensity;
  if ( alpha < 0.004 ) discard;
  fragColor = vec4( uBreathColor, alpha );
}
`;

function resolveBreathAnchor(
  person: THREE.Object3D,
  anchor?: THREE.Object3D | string,
): { host: THREE.Object3D; foundHead: boolean } {
  if (anchor instanceof THREE.Object3D) return { host: anchor, foundHead: true };
  if (typeof anchor === "string") {
    const named = person.getObjectByName(anchor);
    if (named) return { host: named, foundHead: true };
  }
  let headBone: THREE.Object3D | null = null;
  person.traverse((obj) => {
    if (!headBone && /head$/i.test(obj.name)) headBone = obj;
  });
  return headBone ? { host: headBone, foundHead: true } : { host: person, foundHead: false };
}

export function createColdBreath(
  person: THREE.Object3D,
  opts: ColdBreathOptions = {},
): ColdBreathHandle {
  const { host, foundHead } = resolveBreathAnchor(person, opts.anchor);
  const puffCount = Math.max(4, Math.min(48, Math.round(opts.puffCount ?? 14)));
  const breathRate = clamp(opts.breathRate ?? 0.28, 0.05, 3);
  const phaseOffset = Number.isFinite(opts.phaseOffset) ? opts.phaseOffset! : 0;
  const wind: [number, number, number] = opts.wind ?? [0.04, 0.16, 0.22];
  const localOffset: [number, number, number] =
    opts.localOffset ?? (foundHead ? [0, 0.03, 0.11] : [0, 1.52, 0.11]);

  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = baseQuad.index;
  geometry.attributes.position = baseQuad.attributes.position;
  geometry.attributes.uv = baseQuad.attributes.uv;
  geometry.instanceCount = puffCount;

  const offsets = new Float32Array(puffCount * 3);
  const scales = new Float32Array(puffCount);
  const alphas = new Float32Array(puffCount);
  const seeds = new Float32Array(puffCount);
  for (let i = 0; i < puffCount; i++) {
    seeds[i] = pcgUint(i + 101) / 4294967296;
  }

  const offsetAttr = new THREE.InstancedBufferAttribute(offsets, 3);
  const scaleAttr = new THREE.InstancedBufferAttribute(scales, 1);
  const alphaAttr = new THREE.InstancedBufferAttribute(alphas, 1);
  const seedAttr = new THREE.InstancedBufferAttribute(seeds, 1);
  geometry.setAttribute("aPuffOffset", offsetAttr);
  geometry.setAttribute("aPuffScale", scaleAttr);
  geometry.setAttribute("aPuffAlpha", alphaAttr);
  geometry.setAttribute("aPuffSeed", seedAttr);

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uBreathColor: { value: new THREE.Color(opts.color ?? 0xe8eff5) },
      uBreathIntensity: { value: clamp(opts.intensity ?? 0.75, 0, 1.5) },
    },
    vertexShader: BREATH_VERTEX_SHADER,
    fragmentShader: BREATH_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "cold-breath-plume";
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;

  const group = new THREE.Group();
  group.name = "cold-breath";
  group.position.set(localOffset[0], localOffset[1], localOffset[2]);
  group.add(mesh);
  host.add(group);

  const update = (t: number) => {
    const safeT = Number.isFinite(t) ? t : 0;
    const cycle = safeT * breathRate + phaseOffset;
    const cycleIndex = Math.floor(cycle);
    const phase = cycle - cycleIndex;
    const exhaleWindow = 0.56;

    for (let i = 0; i < puffCount; i++) {
      const slot = i / puffCount;
      const emitPhase = slot * 0.34;
      const age = (phase - emitPhase) / exhaleWindow;
      if (age <= 0 || age >= 1) {
        offsets[i * 3] = 0;
        offsets[i * 3 + 1] = 0;
        offsets[i * 3 + 2] = 0;
        scales[i] = 0;
        alphas[i] = 0;
        continue;
      }

      const h1 = pcgUint(cycleIndex * 97 + i * 13 + 3) / 4294967296 - 0.5;
      const h2 = pcgUint(cycleIndex * 97 + i * 13 + 7) / 4294967296 - 0.5;
      const spread = age * 0.095;
      const drag = 1 - Math.exp(-age * 2.4);
      const px = wind[0] * drag + h1 * spread + Math.sin(age * 5.2 + i) * 0.012 * age;
      const py = wind[1] * drag * age + h2 * spread * 0.6;
      const pz = wind[2] * drag + age * 0.14;

      offsets[i * 3] = px;
      offsets[i * 3 + 1] = py;
      offsets[i * 3 + 2] = pz;
      scales[i] = 0.045 + age * 0.19;
      const fadeIn = Math.min(1, age / 0.14);
      const fadeOut = Math.max(0, 1 - Math.max(0, (age - 0.35) / 0.65));
      alphas[i] = fadeIn * fadeOut * fadeOut * 0.42;
    }

    offsetAttr.needsUpdate = true;
    scaleAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  };

  update(0);

  return {
    group,
    update,
    setIntensity(value: number) {
      material.uniforms.uBreathIntensity!.value = clamp(value, 0, 1.5);
    },
    dispose() {
      group.removeFromParent();
      baseQuad.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
